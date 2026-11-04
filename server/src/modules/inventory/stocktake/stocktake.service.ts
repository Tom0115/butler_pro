import { Injectable } from '@nestjs/common';
import type Decimal from 'decimal.js';
import {
  ERR,
  INVENTORY_BIZ_TYPES,
  LOG_ACTIONS,
  LOG_MODULES,
  PRODUCT_STATUS,
} from '@butler/api-contracts';
import type {
  InventoryBizType,
  StocktakeCancelDto,
  StocktakeConfirmDto,
  StocktakeCreateDto,
  StocktakeSaveActualDto,
} from '@butler/api-contracts';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { InventoryService } from '../stock/inventory.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { guardDb } from '../../../common/prisma/guard-db.js';
import { loadCategorySubtreeIds } from '../../../common/utils/category-subtree.js';
import { nextOrderNo } from '../../../common/utils/order-no.js';
import { formatDateTime } from '../../../common/utils/date.js';
import { instantDayWindow } from '../../../common/utils/date-window.js';
import { PRODUCT_DELETED_ON_WRITE } from '../../../common/utils/product-assert.js';
import { sub, qtyText } from '../../../common/utils/money.js';
import {
  applyStatementBudget,
  businessTxOptions,
} from '../../../common/db/statement-budget.js';
import { OperationLogService } from '../../system/operation-log.service.js';
import type { JwtUserPayload } from '../../auth/auth.decorators.js';
import type { StocktakeListQuery } from '@butler/api-contracts';

// 库存盘点（REQUIREMENTS 3.3 / 5.3 / A2）：生成（draft）时快照账面数 → 录入实盘（可多次保存）→ 确认时重读最新账面重算差异（A2「期间有变动按最新账面」）→ 逐商品调库存（stocktake 流水，走 B1）；只记数量差异，不记盈亏金额（不做成本体系）；draft 可作废，confirmed 不可逆（反向走新盘点）。

@Injectable()
export class StocktakeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryService,
    private readonly opLog: OperationLogService,
  ) {}

  async list(query: StocktakeListQuery) {
    // 轻筛选：创建时间窗口 + 隐藏作废（视图开关，默认视图不含作废）；createdAt 是 timestamptz 时刻列 → instantDayWindow（东八区日界折算，dateTo 含全天）
    const createdWindow = instantDayWindow(query.dateFrom, query.dateTo);
    const where = {
      ...(query.hideCancelled ? { status: { not: 'cancelled' as const } } : {}),
      ...(createdWindow ? { createdAt: createdWindow } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.stocktaking.findMany({
        where,
        include: { operator: { select: { name: true } }, _count: { select: { items: true } } },
        orderBy: { id: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.stocktaking.count({ where }),
    ]);
    return {
      list: rows.map((r) => ({
        id: Number(r.id),
        stocktakeNo: r.stocktakeNo,
        status: r.status,
        remark: r.remark,
        operatorName: r.operator.name,
        createdAt: formatDateTime(r.createdAt),
        itemCount: r._count.items,
        canSave: r.status === 'draft',
        canConfirm: r.status === 'draft',
        canCancel: r.status === 'draft',
      })),
      total,
    };
  }

  async detail(id: number) {
    const row = await this.prisma.stocktaking.findUnique({
      where: { id: BigInt(id) },
      include: {
        operator: { select: { name: true } },
        confirmer: { select: { name: true } },
        items: {
          include: { product: { include: { unit: { select: { name: true } } } } },
          orderBy: [{ productId: 'asc' }],
        },
      },
    });
    if (!row) throw new BizException(ERR.ORDER.NOT_EDITABLE, '盘点单不存在');
    return {
      id: Number(row.id),
      stocktakeNo: row.stocktakeNo,
      status: row.status,
      remark: row.remark,
      operatorName: row.operator.name,
      confirmedByName: row.confirmer?.name ?? null,
      confirmedAt: row.confirmedAt ? formatDateTime(row.confirmedAt) : null,
      createdAt: formatDateTime(row.createdAt),
      canSave: row.status === 'draft',
      canConfirm: row.status === 'draft',
      canCancel: row.status === 'draft',
      items: row.items.map((i) => ({
        id: Number(i.id),
        productId: Number(i.productId),
        productName: i.product.name,
        productCode: i.product.code,
        spec: i.product.spec ?? null,
        unitName: i.product.unit?.name ?? null,
        bookQty: qtyText(i.bookQty),
        actualQty: i.actualQty != null ? qtyText(i.actualQty) : null,
        diffQty: i.diffQty != null ? qtyText(i.diffQty) : null,
      })),
    };
  }

  // 生成盘点单：范围 = 全部启用商品 / 某分类（连带子分类）；快照账面数
  async create(dto: StocktakeCreateDto, operator: JwtUserPayload, ip: string) {
    if (dto.scope === 'category' && dto.categoryId == null) {
      throw new BizException(ERR.VALIDATION.FAILED, '请选择盘点分类');
    }
    // 唯一 draft 防线：同时只允许一张录入中盘点单——范围重叠的并行单确认时会按各自旧实盘对最新账面重复调库存，分区盘顺序化即可（A 确认后 B 的快照账面即最新值，各自准确）；这段是 check-then-act，两个并发创建会双双通过，真正的互斥交给 DB 部分唯一索引（stocktakings_one_draft，WHERE status = 'draft'），这里保留快路径只为给出可读文案。
    const draft = await this.prisma.stocktaking.findFirst({
      where: { status: 'draft' },
      select: { stocktakeNo: true },
    });
    if (draft) {
      throw new BizException(
        ERR.ORDER.DRAFT_EXISTS,
        `已有录入中的盘点单 ${draft.stocktakeNo}，请先确认或作废后再新建`,
      );
    }
    let categoryIds: bigint[] | undefined;
    if (dto.scope === 'category' && dto.categoryId != null) {
      // 多级树：连带全部子孙（读一次全量边 + 内存展开，见 loadCategorySubtreeIds）
      categoryIds = await loadCategorySubtreeIds(this.prisma, BigInt(dto.categoryId));
    }

    // 单号走计数器原子取号：必须在事务外——计数器行锁持有到事务提交，放进事务内会让同一天的开单串行化；代价是业务回滚时该号作废（允许跳号）
    const stocktakeNo = await nextOrderNo(this.prisma, 'stocktakings');

    // guardDb 兜 P2002：部分唯一索引 stocktakings_one_draft 命中 = 并发者刚建了 draft，与上面 findFirst 快路径互补——文案一致，正确性由索引保证（铁律 13）
    const stocktakeId = await guardDb(
      () =>
        this.prisma.$transaction(async (tx) => {
          await applyStatementBudget(tx);
          const products = await tx.product.findMany({
            where: {
              status: PRODUCT_STATUS.ENABLED,
              ...(categoryIds ? { categoryId: { in: categoryIds } } : {}),
            },
            include: { inventory: { select: { qty: true } } },
            orderBy: { id: 'asc' },
          });
          const created = await tx.stocktaking.create({
            data: {
              stocktakeNo,
              status: 'draft',
              remark: dto.remark,
              operatorId: BigInt(operator.sub),
              items: {
                create: products.map((p) => ({
                  productId: p.id,
                  bookQty: qtyText(p.inventory?.qty ?? '0'),
                })),
              },
            },
            select: { id: true },
          });
          return created.id;
        }, businessTxOptions()),
      {
        unique: {
          code: ERR.ORDER.DRAFT_EXISTS,
          message: '已有录入中的盘点单（并发创建被拦截），请刷新后确认或作废后再新建',
        },
        // 选完范围（findMany 出快照行）到写明细之间商品被删：FK RESTRICT 兜住，不映射就是 500（2026-11-04 审查 F4）
        fk: PRODUCT_DELETED_ON_WRITE,
        context: 'stocktakeCreate',
      },
    );
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.INVENTORY,
      action: LOG_ACTIONS.STOCKTAKE_CREATE,
      targetId: stocktakeId,
      targetDesc: `盘点单 ${stocktakeNo}`,
      detail: { scope: dto.scope, categoryId: dto.categoryId ?? null },
      ip,
    });
    return { id: Number(stocktakeId), stocktakeNo };
  }

  // 保存实盘数（draft，可多次覆盖保存）
  async saveActual(dto: StocktakeSaveActualDto, operator: JwtUserPayload, ip: string) {
    // 原实现事务内逐行 updateMany，一次保存改上千行就撞 Prisma 交互事务默认 5s（实测 3ms/行 → 1700 行即 P2028）；改为一条 UPDATE ... FROM (VALUES)：先一条语句核对「全部 itemId 都属于本盘点单」，再一条语句批量写值
    await this.prisma.$transaction(
      async (tx) => {
        await applyStatementBudget(tx);
        const st = await tx.stocktaking.findUnique({
          where: { id: BigInt(dto.id) },
          select: { status: true },
        });
        if (!st || st.status !== 'draft') {
          throw new BizException(ERR.ORDER.NOT_EDITABLE, '盘点单不在录入中状态');
        }

        // 必须校验明细归属本单——传别的盘点单的 itemId 就能改到它的实盘数（含已确认单的审计快照）；批量版用一次 EXISTS 比对兜住全部行
        const itemIds = dto.items.map((item) => BigInt(item.itemId));
        const owned = await tx.$queryRaw<Array<{ id: bigint }>>`
          SELECT id FROM stocktaking_items
          WHERE stocktake_id = ${BigInt(dto.id)} AND id IN (${Prisma.join(itemIds.map((id) => Prisma.sql`${id}::bigint`))})
        `;
        if (owned.length !== itemIds.length) {
          const ownedSet = new Set(owned.map((r) => String(r.id)));
          const outsider = dto.items.find((item) => !ownedSet.has(String(item.itemId)));
          throw new BizException(
            ERR.VALIDATION.FAILED,
            `盘点明细 ${outsider?.itemId ?? '(未知)'} 不属于当前盘点单`,
            [{ field: 'items', message: '明细不属于当前盘点单' }],
          );
        }

        const values = Prisma.join(
          dto.items.map(
            (item) => Prisma.sql`(${BigInt(item.itemId)}::bigint, ${qtyText(item.actualQty)}::numeric)`,
          ),
        );
        await tx.$executeRaw`
          UPDATE stocktaking_items AS s SET actual_qty = v.actual_qty
          FROM (VALUES ${values}) AS v(id, actual_qty)
          WHERE s.id = v.id AND s.stocktake_id = ${BigInt(dto.id)}
        `;
      },
      // 兜底：批量后正常不会超 5s，但「保存」是用户可感知动作，宁可给足时间再报错
      { timeout: 30_000, maxWait: 5_000 },
    );
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.INVENTORY,
      action: LOG_ACTIONS.STOCKTAKE_SAVE,
      targetId: BigInt(dto.id),
      targetDesc: `盘点单 ${dto.id} 录入实盘 ${dto.items.length} 行`,
      ip,
    });
    return { success: true as const };
  }

  // 确认（A2）：重读最新账面（期间可能已变动）→ 差异 = 实盘 − 最新账面 → 批量调库存（stocktake 流水，B1），实盘为空的行视为无差异跳过；原实现逐行「FOR UPDATE 读账面 → changeStock（4 条语句）→ 回写明细」实测 9.46ms/行，300 行 2839ms、500 行即撞 Prisma 默认 5s、1200 行 P2028 回滚，商品上千的商家全盘必失败，现改为固定语句数：锁单头 → 一次锁全部库存行（id 序）→ 内存算差异 → 一条 UPDATE 写库存 → 一条 INSERT 写流水 → 一条 UPDATE 回写明细；A1 恒等式不变（仍是锁内读账面 → 锁内算 after → 锁内写回）
  async confirm(dto: StocktakeConfirmDto, operator: JwtUserPayload, ip: string) {
    await this.prisma.$transaction(
      async (tx) => {
        await applyStatementBudget(tx);
        const locked = await tx.$queryRaw<Array<{ id: bigint; status: string; order_no: string }>>`
          SELECT id, status::text AS status, stocktake_no AS "orderNo"
          FROM stocktakings WHERE id = ${BigInt(dto.id)} FOR UPDATE
        `;
        if (locked.length === 0) throw new BizException(ERR.ORDER.NOT_EDITABLE, '盘点单不存在');
        if (locked[0].status !== 'draft') {
          throw new BizException(ERR.ORDER.NOT_EDITABLE, '盘点单已确认或已作废');
        }
        const items = await tx.stocktakingItem.findMany({
          where: { stocktakeId: BigInt(dto.id) },
          orderBy: { productId: 'asc' },
        });

        // A2：期间有变动按最新账面；全量行必须在算差异前锁住——否则「读账面 → 取锁」之间并发出库会让最终库存 = 最新值 + (实盘 − 旧账面) ≠ 实盘；lockStockRows 内部按 product_id 升序 FOR UPDATE，锁序与历史逐行版一致
        const taken = items.filter((item) => item.actualQty != null);
        const lockedQty = await this.inventory.lockStockRows(
          tx,
          taken.map((item) => Number(item.productId)),
        );

        // 差值与回写全在内存里算（Decimal 精确减法），零额外往返
        const changes: Array<{
          productId: number;
          changeQty: Decimal;
          bizType: InventoryBizType;
          bizId: number;
          operatorId: number;
          remark: string;
        }> = [];
        const itemUpdates: Array<{ id: bigint; bookQty: string; diffQty: string }> = [];
        for (const item of taken) {
          const bookNow = lockedQty.get(String(item.productId)) ?? '0';
          const diff = sub(item.actualQty!, bookNow);
          if (!diff.isZero()) {
            changes.push({
              productId: Number(item.productId),
              changeQty: diff,
              bizType: INVENTORY_BIZ_TYPES.STOCKTAKE,
              // 2026-10-22 审计：bizId 必须是盘点单头 id（用 item.id 会串单号）
              bizId: Number(dto.id),
              operatorId: Number(operator.sub),
              remark: '盘点调整',
            });
          }
          itemUpdates.push({ id: item.id, bookQty: qtyText(bookNow), diffQty: qtyText(diff) });
        }

        await this.inventory.changeStockBatch(tx, changes);

        if (itemUpdates.length > 0) {
          const values = Prisma.join(
            itemUpdates.map(
              (u) =>
                Prisma.sql`(${u.id}::bigint, ${u.bookQty}::numeric, ${u.diffQty}::numeric)`,
            ),
          );
          await tx.$executeRaw`
            UPDATE stocktaking_items AS s SET book_qty = v.book_qty, diff_qty = v.diff_qty
            FROM (VALUES ${values}) AS v(id, book_qty, diff_qty)
            WHERE s.id = v.id
          `;
        }

        await tx.stocktaking.update({
          where: { id: BigInt(dto.id) },
          data: {
            status: 'confirmed',
            confirmedBy: BigInt(operator.sub),
            confirmedAt: new Date(),
          },
        });
      },
      // 批量后正常不会超 5s；给足上限避免「盘完了一确认就报系统繁忙」
      { timeout: 30_000, maxWait: 5_000 },
    );
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.INVENTORY,
      action: LOG_ACTIONS.STOCKTAKE_CONFIRM,
      targetId: BigInt(dto.id),
      targetDesc: `盘点单 ${dto.id} 确认`,
      ip,
    });
    return { success: true as const };
  }

  // 作废（仅 draft；confirmed 已调库存不可逆，反向走新盘点）
  async cancel(dto: StocktakeCancelDto, operator: JwtUserPayload, ip: string) {
    await this.prisma.$transaction(async (tx) => {
      await applyStatementBudget(tx);
      const st = await tx.stocktaking.findUnique({ where: { id: BigInt(dto.id) }, select: { status: true } });
      if (!st) throw new BizException(ERR.ORDER.NOT_EDITABLE, '盘点单不存在');
      if (st.status !== 'draft') throw new BizException(ERR.ORDER.NOT_CANCELLABLE, '仅录入中的盘点单可作废');
      await tx.stocktaking.update({ where: { id: BigInt(dto.id) }, data: { status: 'cancelled' } });
    });
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.INVENTORY,
      action: LOG_ACTIONS.STOCKTAKE_CANCEL,
      targetId: BigInt(dto.id),
      targetDesc: `盘点单 ${dto.id} 作废`,
      ip,
    });
    return { success: true as const };
  }
}



