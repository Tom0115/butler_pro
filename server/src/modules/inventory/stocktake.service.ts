import { Injectable } from '@nestjs/common';
import {
  ERR,
  INVENTORY_BIZ_TYPES,
  LOG_ACTIONS,
  LOG_MODULES,
} from '@butler/api-contracts';
import type {
  StocktakeCancelDto,
  StocktakeConfirmDto,
  StocktakeCreateDto,
  StocktakeSaveActualDto,
} from '@butler/api-contracts';
import { PrismaService } from '../prisma/prisma.service.js';
import { InventoryService } from '../inventory/inventory.service.js';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { guardDb } from '../../common/prisma/guard-db.js';
import { collectDescendantIds } from '../../common/utils/category-descendants.js';
import { nextOrderNo } from '../../common/utils/order-no.js';
import { addDays, beijingDayStart, formatDateTime } from '../../common/utils/date.js';
import { sub, qtyText } from '../../common/utils/money.js';
import { OperationLogService } from '../system/operation-log.service.js';
import type { JwtUserPayload } from '../auth/auth.decorators.js';
import type { StocktakeListQuery } from '@butler/api-contracts';

/**
 * 库存盘点（REQUIREMENTS 3.3 / 5.3 / A2）：
 * 生成（draft）时快照账面数 → 录入实盘（可多次保存）→ 确认时重读最新账面重算差异
 * （A2"期间有变动按最新账面"）→ 逐商品调库存（stocktake 流水，走 B1）。
 * 只记数量差异，不记盈亏金额（不做成本体系）。
 * draft 可作废；confirmed 不可逆（反向走新盘点）。
 */

@Injectable()
export class StocktakeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryService,
    private readonly opLog: OperationLogService,
  ) {}

  async list(query: StocktakeListQuery) {
    // 轻筛选（2026-10-12）：创建时间窗口 + 隐藏作废（视图开关，默认视图不含作废）。
    // createdAt（timestamptz）窗口：东八区日历日 → beijingDayStart 折算瞬间；
    // dateTo 上界 = 次日零点严格小于，含 dateTo 全天
    const dateRange =
      query.dateFrom || query.dateTo
        ? {
            createdAt: {
              ...(query.dateFrom ? { gte: beijingDayStart(query.dateFrom) } : {}),
              ...(query.dateTo ? { lt: addDays(beijingDayStart(query.dateTo), 1) } : {}),
            },
          }
        : {};
    const where = {
      ...(query.hideCancelled ? { status: { not: 'cancelled' as const } } : {}),
      ...dateRange,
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

  /** 生成盘点单：范围 = 全部启用商品 / 某分类（连带子分类）；快照账面数 */
  async create(dto: StocktakeCreateDto, operator: JwtUserPayload, ip: string) {
    if (dto.scope === 'category' && dto.categoryId == null) {
      throw new BizException(ERR.VALIDATION.FAILED, '请选择盘点分类');
    }
    // 唯一 draft 防线（2026-10-12 双重调整根治）：同时只允许一张录入中盘点单——范围
    // 重叠的并行单确认时会按各自旧实盘对最新账面重复调库存；分区盘顺序化即可
    //（A 确认后 B 的快照账面即最新值，各自准确）。
    // 2026-10-22 审计：这段是 check-then-act，两个并发创建会双双通过。防线必须交给 DB
    // 部分唯一索引（`stocktakings_one_draft`，WHERE status = 'draft'）——这里保留快路径只为
    // 给出可读文案，真正的互斥由迁移 20261022160000 保证。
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
      const rows = await this.prisma.category.findMany({ select: { id: true, parentId: true } });
      // 多级树：连带全部子孙
      categoryIds = collectDescendantIds(rows, BigInt(dto.categoryId));
    }

    // 单号：计数器原子取号（2026-10-21 加固）。必须在事务外——计数器行锁会持有到
    // 事务提交，放进事务内会让同一天的开单串行化。代价：业务回滚时该号作废（允许跳号）。
    const stocktakeNo = await nextOrderNo(this.prisma, 'stocktakings');

    // guardDb 兜 P2002：部分唯一索引 `stocktakings_one_draft` 命中 = 并发者刚建了 draft。
    // 与上面的 findFirst 快路径互补——文案一致，正确性由索引保证（铁律 13）。
    const stocktakeId = await guardDb(
      () =>
        this.prisma.$transaction(async (tx) => {
          const products = await tx.product.findMany({
            where: {
              status: 'enabled',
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
        }),
      {
        unique: {
          code: ERR.ORDER.DRAFT_EXISTS,
          message: '已有录入中的盘点单（并发创建被拦截），请刷新后确认或作废后再新建',
        },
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

  /** 保存实盘数（draft，可多次覆盖保存） */
  async saveActual(dto: StocktakeSaveActualDto, operator: JwtUserPayload, ip: string) {
    await this.prisma.$transaction(async (tx) => {
      const st = await tx.stocktaking.findUnique({
        where: { id: BigInt(dto.id) },
        select: { status: true },
      });
      if (!st || st.status !== 'draft') {
        throw new BizException(ERR.ORDER.NOT_EDITABLE, '盘点单不在录入中状态');
      }
      for (const item of dto.items) {
        // 2026-10-22 审计：原实现只按 itemId 更新，未校验该明细属于本盘点单——
        // 传别的盘点单的 itemId 就能改到它的实盘数（含已确认单的审计快照）。
        // where 复合 stocktakeId 后，越权/串单直接命中 0 行并报字段级错误。
        const res = await tx.stocktakingItem.updateMany({
          where: { id: BigInt(item.itemId), stocktakeId: BigInt(dto.id) },
          data: { actualQty: qtyText(item.actualQty) },
        });
        if (res.count === 0) {
          throw new BizException(
            ERR.VALIDATION.FAILED,
            `盘点明细 ${item.itemId} 不属于当前盘点单`,
            [{ field: 'items', message: '明细不属于当前盘点单' }],
          );
        }
      }
    });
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

  /**
   * 确认（A2）：重读最新账面（期间可能已变动）→ 差异 = 实盘 − 最新账面 →
   * 逐商品调库存（stocktake 流水，B1）。实盘为空的行视为无差异跳过。
   */
  async confirm(dto: StocktakeConfirmDto, operator: JwtUserPayload, ip: string) {
    await this.prisma.$transaction(async (tx) => {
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
      for (const item of items) {
        if (item.actualQty == null) continue; // 未盘行跳过
        // 最新账面（A2：期间有变动按最新）。
        // 2026-10-22 审计：这里必须先锁行再读，否则「读账面 → changeStock 取锁」之间
        // 并发出库会让最终库存 = 最新值 + (实盘 − 旧账面) ≠ 实盘。
        const inv = await tx.$queryRaw<Array<{ qty: string }>>`
          SELECT qty::text AS qty FROM inventories WHERE product_id = ${item.productId} FOR UPDATE
        `;
        const bookNow = inv.length > 0 ? inv[0]!.qty : '0';
        const diff = sub(item.actualQty, bookNow); // Decimal 精确差值
        if (!diff.isZero()) {
          await this.inventory.changeStock(tx, {
            productId: Number(item.productId),
            changeQty: diff,
            bizType: INVENTORY_BIZ_TYPES.STOCKTAKE,
            // 2026-10-22 审计：原为 item.id（盘点明细行 id），与库存页「biz_id 指向来源
            // 单据单头」的口径不一致——反查 stocktakings 永远对不上，且 item id 与别的
            // 盘点单 id 撞车时会串单号。改为盘点单头 id（changeStock 会在锁内重读，
            // 与上面 FOR UPDATE 同事务，重复加锁无副作用）。
            bizId: Number(dto.id),
            operatorId: Number(operator.sub),
            remark: '盘点调整',
          });
        }
        await tx.stocktakingItem.update({
          where: { id: item.id },
          data: {
            bookQty: qtyText(bookNow),
            diffQty: qtyText(diff),
          },
        });
      }
      await tx.stocktaking.update({
        where: { id: BigInt(dto.id) },
        data: {
          status: 'confirmed',
          confirmedBy: BigInt(operator.sub),
          confirmedAt: new Date(),
        },
      });
    });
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

  /** 作废（仅 draft；confirmed 已调库存不可逆，反向走新盘点） */
  async cancel(dto: StocktakeCancelDto, operator: JwtUserPayload, ip: string) {
    await this.prisma.$transaction(async (tx) => {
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



