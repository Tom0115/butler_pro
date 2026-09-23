import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma-client/client.js';
import {
  BATCH_PRICE_FILTER_MAX,
  ERR,
  LOG_ACTIONS,
  LOG_MODULES,
  PRICE_RISK_MULTIPLIER,
  PRODUCT_STATUS_NAMES,
  adjustPrice,
  isValidPriceText,
} from '@butler/api-contracts';
import type {
  ProductBatchCategoryDto,
  ProductBatchDeleteResult,
  ProductBatchIdsDto,
  ProductBatchPricePlanDto,
  ProductBatchPricePreviewDto,
  ProductBatchPricePreviewResult,
  ProductBatchPriceResult,
  ProductBatchPriceScopeDto,
  ProductBatchStatusDto,
} from '@butler/api-contracts';
import { PrismaService } from '../prisma/prisma.service.js';
import { InventoryService } from '../inventory/inventory.service.js';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { guardDb } from '../../common/prisma/guard-db.js';
import { dec, moneyText } from '../../common/utils/money.js';
import { OperationLogService } from '../system/operation-log.service.js';
import { ProductQueryService } from './product-query.service.js';
import { hasPermission, type JwtUserPayload } from '../auth/auth.decorators.js';

/** 批量改价范围行快照：计算只依赖这几列（from 的唯一事实源） */
interface PriceScopeRow {
  id: bigint;
  code: string;
  name: string;
  salePrice: Prisma.Decimal;
  purchasePrice: Prisma.Decimal | null;
}

/** 批量改价计划行：from/to 均为 canonical 两位文本；to 为 null = 该字段无目标或无法计算 */
interface PricePlanRow {
  id: number;
  code: string;
  name: string;
  saleFrom: string | null;
  saleTo: string | null;
  purchaseFrom: string | null;
  purchaseTo: string | null;
  saleSkipReason: string;
  purchaseSkipReason: string;
}

/**
 * 商品批量操作用例（商品列表多选 → 移至分类 / 启用停用 / 删除 / 批量改价）：
 * - 前三个动作共用契约 ProductBatchIdsSchema 的 id 上限，均只写 products 表（不碰库存数量，规则 B1 无涉）
 * - 批量删除与单个删除同口径（规则 F2）：有出入库流水 / 仍有库存 / 被单据明细引用的商品
 *   跳过并回报原因，其余在一个事务里删除。单据明细引用指尚无流水的单据——未入库采购单、
 *   待出库销售单、盘点单（收货/退货明细必然伴随流水，已被流水预检覆盖，不必重复查）；
 *   预检与删除之间的并发新增引用由 FK 兜底整批回滚成 409
 * - dto 中不存在的 id 回报"不存在或已被删除"（与客户批量删除同口径，遍历 ids 而非查到的行）
 * - 批量改价见文件底部（向导式：范围 → 规则 → 预览 → 执行，预览与执行同源计算）
 * - 每次批量操作写一条 operation_logs，detail 带实际删除/跳过集合可追溯
 */
@Injectable()
export class ProductBatchService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryService,
    private readonly opLog: OperationLogService,
    private readonly query: ProductQueryService,
  ) {}

  /** 批量移至分类：categoryId = null 表示移至未分类（分类无启停态，仅存在性校验） */
  async batchCategory(
    dto: ProductBatchCategoryDto,
    operator: JwtUserPayload,
    ip: string,
  ): Promise<{ updated: number }> {
    if (dto.categoryId != null) {
      const category = await this.prisma.category.findUnique({
        where: { id: BigInt(dto.categoryId) },
        select: { id: true },
      });
      if (!category) {
        throw new BizException(ERR.PRODUCT.CATEGORY_NOT_FOUND, '目标分类不存在或已被删除');
      }
    }
    const ids = dto.ids.map((n) => BigInt(n));
    const result = await guardDb(
      () =>
        this.prisma.product.updateMany({
          where: { id: { in: ids } },
          data: { categoryId: dto.categoryId != null ? BigInt(dto.categoryId) : null },
        }),
      // 预检与写入之间目标分类被并发删除：FK RESTRICT 在此兜成 409（B7：引用性交给 DB）
      {
        fk: {
          code: ERR.PRODUCT.CATEGORY_NOT_FOUND,
          message: '目标分类不存在或已被删除，请刷新后重试',
        },
      },
    );
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.PRODUCT_BATCH_CATEGORY,
      targetDesc: `商品批量改分类（${result.count} 个）`,
      detail: { count: result.count, categoryId: dto.categoryId, ids: dto.ids },
      ip,
    });
    return { updated: result.count };
  }

  async batchStatus(
    dto: ProductBatchStatusDto,
    operator: JwtUserPayload,
    ip: string,
  ): Promise<{ updated: number }> {
    const ids = dto.ids.map((n) => BigInt(n));
    // guardDb 豁免：status 为枚举（契约 zod 锁定）无唯一/FK 约束路径，updateMany 零匹配不抛 P2025
    const result = await this.prisma.product.updateMany({
      where: { id: { in: ids } },
      data: { status: dto.status },
    });
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.PRODUCT_BATCH_STATUS,
      targetDesc: `商品批量${PRODUCT_STATUS_NAMES[dto.status]}（${result.count} 个）`,
      detail: { count: result.count, status: dto.status, ids: dto.ids },
      ip,
    });
    return { updated: result.count };
  }

  async batchDelete(
    dto: ProductBatchIdsDto,
    operator: JwtUserPayload,
    ip: string,
  ): Promise<ProductBatchDeleteResult> {
    const ids = dto.ids.map((n) => BigInt(n));
    const [products, recorded, stocked, itemRefed] = await Promise.all([
      this.prisma.product.findMany({
        where: { id: { in: ids } },
        select: { id: true, name: true },
      }),
      this.prisma.inventoryRecord.findMany({
        where: { productId: { in: ids } },
        distinct: ['productId'],
        select: { productId: true },
      }),
      this.prisma.inventory.findMany({
        where: { productId: { in: ids }, qty: { gt: 0 } },
        select: { productId: true },
      }),
      // 单据明细引用（尚无流水的单据）：预检跳过而非让 FK 整批回滚——用户拿到的是"谁被拦"而非"整批失败"
      Promise.all([
        this.prisma.purchaseOrderItem.findMany({
          where: { productId: { in: ids } },
          distinct: ['productId'],
          select: { productId: true },
        }),
        this.prisma.salesOrderItem.findMany({
          where: { productId: { in: ids } },
          distinct: ['productId'],
          select: { productId: true },
        }),
        this.prisma.stocktakingItem.findMany({
          where: { productId: { in: ids } },
          distinct: ['productId'],
          select: { productId: true },
        }),
      ]).then((groups) => groups.flat()),
    ]);
    const hasRecord = new Set(recorded.map((r) => r.productId.toString()));
    const hasStock = new Set(stocked.map((r) => r.productId.toString()));
    // 销售明细支持自定义行（product_id 可空），空引用不参与比对
    const hasItemRef = new Set(
      itemRefed.flatMap((r) => (r.productId != null ? [r.productId.toString()] : [])),
    );
    const nameById = new Map(products.map((p) => [p.id.toString(), p.name]));

    const deletable: bigint[] = [];
    const skipped: ProductBatchDeleteResult['skipped'] = [];
    for (const id of dto.ids) {
      const key = String(id);
      const name = nameById.get(key);
      if (name === undefined) {
        skipped.push({ id, name: `#${id}`, reason: '不存在或已被删除' });
      } else if (hasRecord.has(key)) {
        skipped.push({ id, name, reason: '已有出入库流水或单据记录' });
      } else if (hasStock.has(key)) {
        skipped.push({ id, name, reason: '仍有库存' });
      } else if (hasItemRef.has(key)) {
        skipped.push({ id, name, reason: '已被单据明细引用（采购单/销售单/盘点单）' });
      } else {
        deletable.push(BigInt(id));
      }
    }

    let deletedIds: number[] = [];
    if (deletable.length) {
      const aliveIds = await guardDb(
        () =>
          this.prisma.$transaction(async (tx) => {
            // 事务内以实际存在者为准：并发已被他人删除的不进本次删除集，审计 deletedIds 与 deleted 恒一致
            const alive = await tx.product.findMany({
              where: { id: { in: deletable } },
              select: { id: true },
            });
            const targets = alive.map((p) => p.id);
            if (targets.length) {
              await this.inventory.purgeZeroStock(tx, targets);
              await tx.product.deleteMany({ where: { id: { in: targets } } });
            }
            return targets;
          }),
        {
          // 预检与删除之间的并发新增引用（B7：引用性交给 DB）
          fk: {
            code: ERR.PRODUCT.IN_USE,
            message: '部分商品已被单据引用，本次未删除任何商品；可改为停用',
          },
        },
      );
      deletedIds = aliveIds.map((id) => Number(id));
    }

    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.PRODUCT_BATCH_DELETE,
      targetDesc: `商品批量删除（${deletedIds.length} 个，跳过 ${skipped.length} 个）`,
      detail: { deleted: deletedIds.length, deletedIds, skipped },
      ip,
    });
    return { deleted: deletedIds.length, skipped };
  }

  // ---------------- 批量改价（REQUIREMENTS 3.1，2026-09-23 二次重构：范围 → 规则 → 预览 → 执行） ----------------

  /**
   * 预览：范围 + 规则 + 覆盖 → 全范围同源计算（与 execute 共用 computePricePlan，
   * "预览即结果"）。汇总对全范围统计，明细按 keyword/changedOnly 过滤后分页。
   */
  async batchPricePreview(
    dto: ProductBatchPricePreviewDto,
    operator: JwtUserPayload,
  ): Promise<ProductBatchPricePreviewResult> {
    this.assertPurchaseAllowed(dto, operator);
    const scopeRows = await this.loadPriceScopeRows(this.prisma, dto.scope);
    const plan = this.computePricePlan(scopeRows, dto);
    return this.paginatePreview(plan, dto);
  }

  /**
   * 执行：单事务内重算计划并原子落库——售价/进货价一次提交无中间态；规则按提交时刻现价
   * 计算（"涨 5%"语义即如此，杜绝前端算好绝对价的时间差漂移）。成本四件套为流水推导的
   * 计算结果（铁律 9），永不开放批量改。
   */
  async batchPriceExecute(
    dto: ProductBatchPricePlanDto,
    operator: JwtUserPayload,
    ip: string,
  ): Promise<ProductBatchPriceResult> {
    this.assertPurchaseAllowed(dto, operator);
    const { result, changes } = await guardDb(
      () =>
        this.prisma.$transaction(async (tx) => {
          const scopeRows = await this.loadPriceScopeRows(tx, dto.scope);
          const plan = this.computePricePlan(scopeRows, dto);
          if (plan.invalid.length) {
            // 规则是用户意图：算出非法价（≤ 0 / 超列宽）静默跳过一半比失败更糟——整批拒绝（预览阶段已可见）
            throw new BizException(
              ERR.PRODUCT.BATCH_PRICE_INVALID,
              '存在改后价格非法的商品，请调整规则或取整后重试',
              { invalid: plan.invalid },
            );
          }
          // to === from 的行不算改动（规则刷出与现价相同的值不动库）
          const updates = plan.rows.filter(
            (r) =>
              (r.saleTo != null && r.saleTo !== r.saleFrom) ||
              (r.purchaseTo != null && r.purchaseTo !== r.purchaseFrom),
          );
          const updatedIds = await this.updatePrices(tx, updates);
          // 快照与写入之间被并发删除的行 RETURNING 不覆盖即缺失（B7：以 DB 实际结果为准）
          const updated = new Set(updatedIds.map((id) => Number(id)));
          for (const u of updates) {
            if (!updated.has(u.id)) {
              plan.skipped.push({ id: u.id, name: u.name, reason: '不存在或已被删除' });
            }
          }
          const touched = (r: PricePlanRow, from: string | null, to: string | null) =>
            updated.has(r.id) && to != null && to !== from;
          const result: ProductBatchPriceResult = {
            updated: updatedIds.length,
            saleUpdated: updates.filter((u) => touched(u, u.saleFrom, u.saleTo)).length,
            purchaseUpdated: updates.filter((u) => touched(u, u.purchaseFrom, u.purchaseTo)).length,
            skipped: plan.skipped,
          };
          const changes = updates
            .filter((u) => updated.has(u.id))
            .map((u) => ({
              id: u.id,
              code: u.code,
              ...(touched(u, u.saleFrom, u.saleTo)
                ? { sale: { from: u.saleFrom, to: u.saleTo } }
                : {}),
              ...(touched(u, u.purchaseFrom, u.purchaseTo)
                ? { purchase: { from: u.purchaseFrom, to: u.purchaseTo } }
                : {}),
            }));
          return { result, changes };
        }),
      { context: 'productBatch.priceExecute' },
    );

    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.PRODUCT_BATCH_PRICE,
      targetDesc: `商品批量改价（售价 ${result.saleUpdated} · 进货价 ${result.purchaseUpdated}，跳过 ${result.skipped.length}）`,
      detail: {
        // 改价为敏感操作（REQUIREMENTS 178 改价留痕）：意图（范围 + 规则）与结果（全量 from/to）双留痕
        scope: dto.scope,
        rules: { sale: dto.saleRule, purchase: dto.purchaseRule },
        overrideCount: dto.overrides.length,
        updated: result.updated,
        saleUpdated: result.saleUpdated,
        purchaseUpdated: result.purchaseUpdated,
        changes,
        skipped: result.skipped,
      },
      ip,
    });
    return result;
  }

  /** 进货价目标的字段级权限（铁律 12）：路由 Guard 只挂 product.manage，cost 在此二次校验 */
  private assertPurchaseAllowed(
    dto: Pick<ProductBatchPricePlanDto, 'purchaseRule' | 'overrides'>,
    operator: JwtUserPayload,
  ): void {
    const touchesPurchase =
      dto.purchaseRule != null || dto.overrides.some((o) => o.purchasePrice != null);
    if (touchesPurchase && !hasPermission(operator, 'product.cost')) {
      throw new BizException(ERR.AUTH.FORBIDDEN, '无进货价管理权限，不能修改进货价');
    }
  }

  /** 拉范围行（ids = 勾选清单；filter = 与列表同源的筛选口径，见 ProductQueryService.scopeWhere） */
  private async loadPriceScopeRows(
    client: Prisma.TransactionClient | PrismaService,
    scope: ProductBatchPriceScopeDto,
  ): Promise<PriceScopeRow[]> {
    const select = { id: true, code: true, name: true, salePrice: true, purchasePrice: true };
    if (scope.kind === 'ids') {
      const ids = scope.ids.map((n) => BigInt(n));
      return client.product.findMany({ where: { id: { in: ids } }, select, orderBy: { code: 'asc' } });
    }
    const sw = await this.query.scopeWhere(scope.filter, client);
    if (sw.kind === 'prisma') {
      const total = await client.product.count({ where: sw.where });
      this.assertScopeSize(total);
      return client.product.findMany({ where: sw.where, select, orderBy: { code: 'asc' } });
    }
    const counted = await client.$queryRaw<Array<{ count: bigint }>>`
      SELECT COUNT(*)::bigint AS count FROM products WHERE ${sw.whereSql}
    `;
    this.assertScopeSize(Number(counted[0]?.count ?? 0));
    return client.$queryRaw<PriceScopeRow[]>`
      SELECT id, code, name, sale_price AS "salePrice", purchase_price AS "purchasePrice"
      FROM products WHERE ${sw.whereSql} ORDER BY code ASC
    `;
  }

  /** 筛选范围服务端兜底（前端 Step1 已按列表 total 预判，此处拦"预判后又被新建商品撑大"的窗口） */
  private assertScopeSize(total: number): void {
    if (total > BATCH_PRICE_FILTER_MAX) {
      throw new BizException(
        ERR.PRODUCT.BATCH_SCOPE_TOO_LARGE,
        `筛选范围共 ${total} 个商品，超过单次上限 ${BATCH_PRICE_FILTER_MAX}，请先收窄筛选条件`,
      );
    }
  }

  /**
   * 计划计算（预览与执行同源的实现本体）：覆盖值优先于规则；规则算出非法价收集为
   * invalid（预览展示 / 执行整批拒绝）；进货价未设置 × 加减/百分比标记 skip 原因；
   * 覆盖行指向范围外商品回报跳过。from 恒取自快照现价（moneyText 收口 canonical）。
   */
  private computePricePlan(
    scopeRows: PriceScopeRow[],
    dto: Pick<ProductBatchPricePlanDto, 'saleRule' | 'purchaseRule' | 'overrides'>,
  ): { rows: PricePlanRow[]; skipped: ProductBatchPriceResult['skipped']; invalid: string[] } {
    const overrideById = new Map(dto.overrides.map((o) => [o.id, o]));
    const rows: PricePlanRow[] = [];
    const skipped: ProductBatchPriceResult['skipped'] = [];
    const invalid: string[] = [];
    const seen = new Set<number>();

    for (const row of scopeRows) {
      const id = Number(row.id);
      seen.add(id);
      const ov = overrideById.get(id);
      const saleFrom = moneyText(row.salePrice.toString());
      const purchaseFrom =
        row.purchasePrice != null ? moneyText(row.purchasePrice.toString()) : null;

      let saleTo: string | null = null;
      const saleSkipReason = '';
      if (ov?.salePrice != null) {
        saleTo = moneyText(ov.salePrice);
      } else if (dto.saleRule) {
        try {
          const to = adjustPrice(saleFrom, dto.saleRule);
          if (isValidPriceText(to)) saleTo = to;
          else invalid.push(`${row.code} ${row.name}：售价 ${saleFrom} → ${to}（须大于 0）`);
        } catch {
          invalid.push(`${row.code} ${row.name}：售价按规则计算超出金额上限`);
        }
      }

      let purchaseTo: string | null = null;
      let purchaseSkipReason = '';
      if (ov?.purchasePrice != null) {
        purchaseTo = moneyText(ov.purchasePrice);
      } else if (dto.purchaseRule) {
        if (purchaseFrom == null && dto.purchaseRule.mode !== 'set') {
          purchaseSkipReason = '进货价未设置，加减/百分比无法计算';
        } else {
          try {
            const to = adjustPrice(purchaseFrom ?? '0', dto.purchaseRule);
            if (isValidPriceText(to)) purchaseTo = to;
            else {
              invalid.push(
                `${row.code} ${row.name}：进货价 ${purchaseFrom ?? '未设置'} → ${to}（须大于 0）`,
              );
            }
          } catch {
            invalid.push(`${row.code} ${row.name}：进货价按规则计算超出金额上限`);
          }
        }
      }

      rows.push({
        id,
        code: row.code,
        name: row.name,
        saleFrom,
        saleTo,
        purchaseFrom,
        purchaseTo,
        saleSkipReason,
        purchaseSkipReason,
      });
    }

    for (const o of dto.overrides) {
      if (!seen.has(o.id)) {
        skipped.push({ id: o.id, name: `#${o.id}`, reason: '不在改价范围内（不存在或未命中筛选）' });
      }
    }
    return { rows, skipped, invalid };
  }

  /** 预览组装：汇总全范围统计 + 明细过滤分页（keyword 匹配编码/名称，changedOnly 只看有变动） */
  private paginatePreview(
    plan: { rows: PricePlanRow[]; invalid: string[] },
    dto: ProductBatchPricePreviewDto,
  ): ProductBatchPricePreviewResult {
    const changed = (r: PricePlanRow) =>
      (r.saleTo != null && r.saleTo !== r.saleFrom) ||
      (r.purchaseTo != null && r.purchaseTo !== r.purchaseFrom);

    const hasSale = dto.saleRule != null || dto.overrides.some((o) => o.salePrice != null);
    const hasPurchase =
      dto.purchaseRule != null || dto.overrides.some((o) => o.purchasePrice != null);

    const sale = { up: 0, down: 0, skipped: 0 };
    const purchase = { up: 0, down: 0, skipped: 0 };
    let changedRows = 0;
    let riskyRows = 0;
    const risk = dec(String(PRICE_RISK_MULTIPLIER));
    for (const r of plan.rows) {
      if (changed(r)) changedRows++;
      if (r.saleSkipReason) sale.skipped++;
      else if (hasSale && r.saleTo != null && r.saleFrom != null) {
        const to = dec(r.saleTo);
        if (to.gt(dec(r.saleFrom))) sale.up++;
        else if (to.lt(dec(r.saleFrom))) sale.down++;
        if (to.gte(dec(r.saleFrom).times(risk))) riskyRows++;
      }
      if (r.purchaseSkipReason) purchase.skipped++;
      else if (hasPurchase && r.purchaseTo != null && r.purchaseFrom != null) {
        const to = dec(r.purchaseTo);
        if (to.gt(dec(r.purchaseFrom))) purchase.up++;
        else if (to.lt(dec(r.purchaseFrom))) purchase.down++;
        if (to.gte(dec(r.purchaseFrom).times(risk))) riskyRows++;
      }
    }

    let filtered = plan.rows;
    if (dto.changedOnly) filtered = filtered.filter(changed);
    const kw = dto.keyword?.trim().toLowerCase();
    if (kw) {
      filtered = filtered.filter(
        (r) => r.code.toLowerCase().includes(kw) || r.name.toLowerCase().includes(kw),
      );
    }
    const start = (dto.page - 1) * dto.pageSize;
    return {
      summary: {
        total: plan.rows.length,
        changedRows,
        riskyRows,
        sale: hasSale ? sale : null,
        purchase: hasPurchase ? purchase : null,
      },
      invalid: plan.invalid,
      list: filtered.slice(start, start + dto.pageSize),
      total: filtered.length,
    };
  }

  /**
   * 批量写入：VALUES 单 SQL 按行赋值（每行 to 各异，updateMany 表达不了），分批 500 防
   * 参数溢出；null 列 = 该行不动该字段（COALESCE 保现值）。RETURNING 拿实际更新集，
   * 快照后并发删除的行自然缺失，由调用方回报跳过。
   */
  private async updatePrices(
    tx: Prisma.TransactionClient,
    rows: PricePlanRow[],
  ): Promise<bigint[]> {
    const updated: bigint[] = [];
    const BATCH = 500;
    for (let i = 0; i < rows.length; i += BATCH) {
      const chunk = rows.slice(i, i + BATCH);
      const values = chunk.map(
        (r) =>
          Prisma.sql`(${BigInt(r.id)}::bigint, ${r.saleTo ?? null}::numeric, ${r.purchaseTo ?? null}::numeric)`,
      );
      const got = await tx.$queryRaw<Array<{ id: bigint }>>`
        UPDATE products AS p
        SET sale_price = COALESCE(v.sale, p.sale_price),
            purchase_price = COALESCE(v.purchase, p.purchase_price)
        FROM (VALUES ${Prisma.join(values)}) AS v(id, sale, purchase)
        WHERE p.id = v.id
        RETURNING p.id
      `;
      updated.push(...got.map((g) => g.id));
    }
    return updated;
  }
}
