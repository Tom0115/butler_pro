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
import { nextOrderNo, isUniqueConflict } from '../../common/utils/order-no.js';
import { formatDateTime } from '../../common/utils/date.js';
import { round2, sub, add, mul, moneyText, qtyText, type DecInput } from '../../common/utils/money.js';
import { OperationLogService } from '../system/operation-log.service.js';
import type { JwtUserPayload } from '../auth/auth.decorators.js';

/**
 * 库存盘点（REQUIREMENTS 3.4 / 5.3 / A8）：
 * 生成（draft）时快照账面数 → 录入实盘（可多次保存）→ 确认时重读最新账面重算差异
 * （A8"期间有变动按最新账面"）→ 逐商品调库存（stocktake 流水，走 B1）→ 盈亏金额
 * = Σ(diff × 当时均价)。draft 可作废；confirmed 不可逆（反向走新盘点）。
 */
const Q = (n: DecInput) => round2(n).toFixed(2);

@Injectable()
export class StocktakeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryService,
    private readonly opLog: OperationLogService,
  ) {}

  async list(query: { page: number; pageSize: number }) {
    const [rows, total] = await Promise.all([
      this.prisma.stocktaking.findMany({
        include: { operator: { select: { name: true } }, _count: { select: { items: true } } },
        orderBy: { id: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.stocktaking.count(),
    ]);
    return {
      list: rows.map((r) => ({
        id: Number(r.id),
        stocktakeNo: r.stocktakeNo,
        status: r.status,
        diffAmount: r.diffAmount != null ? moneyText(r.diffAmount) : null,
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
      diffAmount: row.diffAmount != null ? moneyText(row.diffAmount) : null,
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
    let categoryIds: bigint[] | undefined;
    if (dto.scope === 'category' && dto.categoryId != null) {
      const children = await this.prisma.category.findMany({
        where: { parentId: BigInt(dto.categoryId) },
        select: { id: true },
      });
      categoryIds = [BigInt(dto.categoryId), ...children.map((c) => c.id)];
    }

    let lastErr: unknown = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const { stocktakeNo, stocktakeId } = await this.prisma.$transaction(async (tx) => {
          const stocktakeNo = await nextOrderNo(tx, 'stocktakings', 'PD');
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
                  bookQty: Q(p.inventory?.qty ?? 0),
                })),
              },
            },
            select: { id: true },
          });
          return { stocktakeNo, stocktakeId: created.id };
        });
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
        return { stocktakeNo };
      } catch (e) {
        lastErr = e;
        if (!isUniqueConflict(e)) throw e;
      }
    }
    throw lastErr;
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
        await tx.stocktakingItem.update({
          where: { id: BigInt(item.itemId) },
          data: { actualQty: Q(item.actualQty) },
        });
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
   * 确认（A8）：重读最新账面（期间可能已变动）→ 差异 = 实盘 − 最新账面 →
   * 逐商品调库存（stocktake 流水，B1）→ 盈亏金额 = Σ(diff × 当时均价)。
   * 实盘为空的行视为无差异跳过。
   */
  async confirm(dto: StocktakeConfirmDto, operator: JwtUserPayload, ip: string) {
    let diffAmount = '0.00';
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
      let totalDiffAmount = add(0);
      for (const item of items) {
        if (item.actualQty == null) continue; // 未盘行跳过
        // 最新账面（A8：期间有变动按最新）
        const inv = await tx.inventory.findUnique({
          where: { productId: item.productId },
          select: { qty: true },
        });
        const bookNow = inv != null ? inv.qty : 0;
        const diff = sub(item.actualQty, bookNow); // Decimal 精确差值
        const avgRow = await tx.$queryRaw<Array<{ avg_cost: string | null }>>`
          SELECT p.avg_cost::text AS avg_cost FROM products p WHERE p.id = ${item.productId} FOR UPDATE
        `;
        const avgCost = avgRow[0]?.avg_cost == null ? 0 : avgRow[0].avg_cost;
        if (!diff.isZero()) {
          await this.inventory.changeStock(tx, {
            productId: Number(item.productId),
            changeQty: diff,
            bizType: INVENTORY_BIZ_TYPES.STOCKTAKE,
            bizId: Number(item.id),
            operatorId: Number(operator.sub),
            remark: '盘点调整',
          });
          totalDiffAmount = add(totalDiffAmount, mul(diff, avgCost)); // 带符号盈亏
        }
        await tx.stocktakingItem.update({
          where: { id: item.id },
          data: {
            bookQty: round2(bookNow).toFixed(2),
            diffQty: diff.toFixed(2),
          },
        });
      }
      diffAmount = moneyText(totalDiffAmount);
      await tx.stocktaking.update({
        where: { id: BigInt(dto.id) },
        data: {
          status: 'confirmed',
          diffAmount: round2(totalDiffAmount).toFixed(2),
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
      detail: { diffAmount },
      ip,
    });
    return { diffAmount };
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

