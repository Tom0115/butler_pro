import { Injectable } from '@nestjs/common';
import {
  ERR,
  LOG_ACTIONS,
  LOG_MODULES,
  PRODUCT_STATUS_NAMES,
  adjustPrice,
  isValidPriceText,
} from '@butler/api-contracts';
import type {
  PriceAdjust,
  ProductBatchCategoryDto,
  ProductBatchDeleteResult,
  ProductBatchIdsDto,
  ProductBatchPriceDto,
  ProductBatchPriceResult,
  ProductBatchStatusDto,
} from '@butler/api-contracts';
import { PrismaService } from '../prisma/prisma.service.js';
import { InventoryService } from '../inventory/inventory.service.js';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { guardDb } from '../../common/prisma/guard-db.js';
import { OperationLogService } from '../system/operation-log.service.js';
import type { JwtUserPayload } from '../auth/auth.decorators.js';

/**
 * 商品批量操作用例（商品列表多选 → 移至分类 / 启用停用 / 删除）：
 * - 三个动作共用契约 ProductBatchIdsSchema 的 id 上限，均只写 products 表（不碰库存数量，规则 B1 无涉）
 * - 批量删除与单个删除同口径（规则 F2）：有出入库流水 / 仍有库存 / 被单据明细引用的商品
 *   跳过并回报原因，其余在一个事务里删除。单据明细引用指尚无流水的单据——未入库采购单、
 *   待出库销售单、盘点单（收货/退货明细必然伴随流水，已被流水预检覆盖，不必重复查）；
 *   预检与删除之间的并发新增引用由 FK 兜底整批回滚成 409
 * - dto 中不存在的 id 回报"不存在或已被删除"（与客户批量删除同口径，遍历 ids 而非查到的行）
 * - 每次批量操作写一条 operation_logs，detail 带实际删除/跳过集合可追溯
 */
@Injectable()
export class ProductBatchService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryService,
    private readonly opLog: OperationLogService,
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

  /**
   * 批量改价（REQUIREMENTS 3.1，2026-09-23）：售价/进货价（人工维护价）三模式调整。
   * 计算与前端预览同源（money-core adjustPrice），预览即结果；结果合法性（> 0 且 ≤ 列宽）
   * 整批校验——任一违规全部拒绝并点名；进货价未设置的项在 offset/percent 下跳过回报（set 可直接赋值）。
   * 成本四件套为流水推导的计算结果（铁律 9），永不开放批量改。
   */
  async batchPrice(
    dto: ProductBatchPriceDto,
    target: 'sale' | 'purchase',
    operator: JwtUserPayload,
    ip: string,
  ): Promise<ProductBatchPriceResult> {
    const adjust: PriceAdjust =
      dto.mode === 'set'
        ? { mode: 'set', sign: '+', value: dto.price }
        : dto.mode === 'offset'
          ? { mode: 'offset', sign: dto.sign, value: dto.delta }
          : { mode: 'percent', sign: dto.sign, value: dto.percent };
    const priceOf = (r: { salePrice: { toString(): string }; purchasePrice: { toString(): string } | null }) =>
      target === 'sale' ? r.salePrice.toString() : (r.purchasePrice?.toString() ?? null);

    const { changes, skipped } = await guardDb(
      () =>
        this.prisma.$transaction(async (tx) => {
          const ids = dto.ids.map((n) => BigInt(n));
          const rows = await tx.product.findMany({
            where: { id: { in: ids } },
            select: { id: true, code: true, name: true, salePrice: true, purchasePrice: true },
          });
          const rowById = new Map(rows.map((r) => [r.id.toString(), r]));

          const skipped: ProductBatchPriceResult['skipped'] = [];
          const targets: Array<{ id: bigint; code: string; name: string; from: string | null; to: string }> = [];
          const invalid: Array<{ name: string; code: string; from: string | null; to: string }> = [];
          for (const id of dto.ids) {
            const key = String(id);
            const row = rowById.get(key);
            if (!row) {
              skipped.push({ id, name: `#${id}`, reason: '不存在或已被删除' });
              continue;
            }
            const current = priceOf(row);
            if (current == null && adjust.mode !== 'set') {
              skipped.push({ id, name: row.name, reason: '进货价未设置，无法按比例/加减调整' });
              continue;
            }
            try {
              const to = adjustPrice(current ?? '0', adjust);
              if (!isValidPriceText(to)) {
                invalid.push({ name: row.name, code: row.code, from: current, to });
                continue;
              }
              targets.push({ id: row.id, code: row.code, name: row.name, from: current, to });
            } catch {
              // moneyText 值域护栏：结果超出 decimal(12,2) 上限，记违规项待整批拒绝
              invalid.push({ name: row.name, code: row.code, from: current, to: '超出上限' });
            }
          }
          if (invalid.length) {
            throw new BizException(
              ERR.PRODUCT.PRICE_RESULT_INVALID,
              `部分商品改价后价格非法（${invalid[0].name}：${invalid[0].from ?? '未设置'} → ${invalid[0].to} 等 ${invalid.length} 项），本次未修改任何价格`,
              invalid.slice(0, 5),
            );
          }
          for (const t of targets) {
            await tx.product.update({
              where: { id: t.id },
              data: target === 'sale' ? { salePrice: t.to } : { purchasePrice: t.to },
            });
          }
          return { changes: targets, skipped };
        }),
      {
        // 读与改之间商品被并发删除：P2025 统一翻译，事务整体回滚
        notFound: { code: ERR.PRODUCT.NOT_FOUND, message: '部分商品不存在或已被删除，请刷新后重试' },
        context: 'productBatch.price',
      },
    );

    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.PRODUCT_BATCH_PRICE,
      targetDesc: `商品批量改价（${target === 'sale' ? '售价' : '进货价'} ${changes.length} 个，跳过 ${skipped.length} 个）`,
      detail: {
        target,
        mode: adjust.mode,
        value: adjust.value,
        ...(adjust.mode === 'set' ? {} : { sign: adjust.sign }),
        updated: changes.length,
        // 改价为敏感操作（REQUIREMENTS 3.9/178 改价留痕）：全量 before/after 可追溯
        changes: changes.map((c) => ({ id: Number(c.id), code: c.code, from: c.from, to: c.to })),
        skipped,
      },
      ip,
    });
    return { updated: changes.length, skipped };
  }
}
