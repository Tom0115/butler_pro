import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma-client/client.js';
import {
  ERR,
  INVENTORY_BIZ_TYPES,
  LOG_ACTIONS,
  LOG_MODULES,
  PURCHASE_ORDER_STATUS,
} from '@butler/api-contracts';
import type {
  ConfirmReceiptDto,
  DirectInboundDto,
  PurchaseCancelDto,
  PurchaseCreateDto,
  PurchaseListQuery,
  PurchaseUpdateDto,
} from '@butler/api-contracts';
import { PrismaService } from '../prisma/prisma.service.js';
import { InventoryService } from '../inventory/inventory.service.js';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { nextOrderNo, isUniqueConflict } from '../../common/utils/order-no.js';
import { add } from '../../common/utils/money.js';
import { formatDate, formatDateTime } from '../../common/utils/date.js';
import { allocateFreight, calcLineAmount, weightedAvgCost } from './purchase-calc.js';
import { OperationLogService } from '../system/operation-log.service.js';
import type { JwtUserPayload } from '../auth/auth.decorators.js';

/**
 * 采购模块（REQUIREMENTS 3.2 / 5.1 / 规则 C 组）：
 * - 开单在途：不动库存、不生成应付（C1）
 * - 编辑：仅 in_transit 可改（部分入库/已入库的冲正重入编辑后续里程碑）；乐观锁 B3
 * - 取消：仅 in_transit，取消 ≈ 作废，限管理员（铁律 10，权限码 sale.void）
 * - 货到确认：单事务 = 锁单 → 生成入库批次 → 逐商品（id 序防死锁）锁商品行 →
 *   加库存+流水（B1）→ 均价重算（A3+A6，money.ts/allocateFreight）→ 最近进价联动（C6）
 * - 金额全部走 money.ts 口径（round2 行金额、half-up、值域护栏）
 */

type Tx = Prisma.TransactionClient;

/** 详情查询的统一 include（findUnique 与 toDto 类型共用，保证推导一致） */
const orderInclude = {
  supplier: { select: { name: true } },
  creator: { select: { name: true } },
  items: {
    include: { product: { include: { unit: { select: { name: true } } } } },
    orderBy: { id: 'asc' as const },
  },
  receipts: {
    include: {
      operator: { select: { name: true } },
      items: { include: { product: { select: { name: true } } }, orderBy: { id: 'asc' as const } },
    },
    orderBy: { id: 'desc' as const },
  },
} satisfies Prisma.PurchaseOrderInclude;

type OrderRow = Prisma.PurchaseOrderGetPayload<{ include: typeof orderInclude }>;

const Q = (n: number) => n.toFixed(2);
/** date-only 输入转 Date（@db.Date 列；formatDate 输出侧同口径） */
const D = (s: string) => new Date(s);

@Injectable()
export class PurchaseService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryService,
    private readonly opLog: OperationLogService,
  ) {}

  // ---------------- 查询 ----------------

  async list(query: PurchaseListQuery) {
    const where = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.keyword
        ? {
            OR: [
              { orderNo: { contains: query.keyword } },
              { supplier: { name: { contains: query.keyword } } },
            ],
          }
        : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.purchaseOrder.findMany({
        where,
        include: { supplier: { select: { name: true } }, creator: { select: { name: true } } },
        orderBy: [{ orderDate: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.purchaseOrder.count({ where }),
    ]);
    return {
      list: rows.map((r) => ({
        id: Number(r.id),
        orderNo: r.orderNo,
        supplierId: Number(r.supplierId),
        supplierName: r.supplier.name,
        status: r.status,
        totalAmount: Number(r.totalAmount),
        freight: Number(r.freight),
        orderDate: formatDate(r.orderDate),
        expectedArrivalDate: r.expectedArrivalDate ? formatDate(r.expectedArrivalDate) : null,
        logisticsNo: r.logisticsNo,
        cancelReason: r.cancelReason,
        remark: r.remark,
        creatorName: r.creator.name,
        createdAt: formatDateTime(r.createdAt),
        updatedAt: formatDateTime(r.updatedAt),
        canEdit: r.status !== PURCHASE_ORDER_STATUS.CANCELLED,
        canConfirm: r.status === PURCHASE_ORDER_STATUS.IN_TRANSIT || r.status === PURCHASE_ORDER_STATUS.PARTIAL,
        canCancel: r.status === PURCHASE_ORDER_STATUS.IN_TRANSIT,
        items: undefined,
      })),
      total,
    };
  }

  async detail(id: number) {
    const row = await this.prisma.purchaseOrder.findUnique({
      where: { id: BigInt(id) },
      include: orderInclude,
    });
    if (!row) throw new BizException(ERR.ORDER.NOT_EDITABLE, '采购单不存在或已被删除');
    return this.toDto(row);
  }

  // ---------------- 开单 / 编辑 / 取消 ----------------

  async create(dto: PurchaseCreateDto, operator: JwtUserPayload, ip: string) {
    await this.assertSupplier(dto.supplierId);
    this.assertNoDuplicateProduct(dto.items.map((i) => i.productId));
    const lines = dto.items.map((i) => ({
      productId: i.productId,
      orderedQty: Q(i.orderedQty),
      unitPrice: Q(i.unitPrice),
      amount: Q(calcLineAmount(i.orderedQty, i.unitPrice)),
      remark: i.remark,
    }));
    const totalAmount = add(...lines.map((l) => l.amount)).toFixed(2);

    // 单号唯一索引兜底并发重号（B2）：冲突整事务重试 ≤3 次
    let lastErr: unknown = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const row = await this.prisma.$transaction(async (tx) => {
          const orderNo = await nextOrderNo(tx, 'purchase_orders', 'CG');
          return tx.purchaseOrder.create({
            data: {
              orderNo,
              supplierId: dto.supplierId,
              status: 'in_transit',
              totalAmount,
              orderDate: D(dto.orderDate),
              expectedArrivalDate: dto.expectedArrivalDate ? D(dto.expectedArrivalDate) : null,
              logisticsNo: dto.logisticsNo,
              remark: dto.remark,
              creatorId: BigInt(operator.sub),
              items: { create: lines },
            },
          });
        });
        await this.opLog.log({
          userId: BigInt(operator.sub),
          username: operator.username,
          module: LOG_MODULES.PURCHASE,
          action: LOG_ACTIONS.PURCHASE_CREATE,
          targetId: row.id,
          targetDesc: `采购单 ${row.orderNo}`,
          detail: { totalAmount, lines: lines.length },
          ip,
        });
        return this.detail(Number(row.id));
      } catch (e) {
        lastErr = e;
        if (!isUniqueConflict(e)) throw e;
      }
    }
    throw lastErr;
  }

  async update(dto: PurchaseUpdateDto, operator: JwtUserPayload, ip: string) {
    await this.assertSupplier(dto.supplierId);
    this.assertNoDuplicateProduct(dto.items.map((i) => i.productId));
    const lines = dto.items.map((i) => ({
      productId: i.productId,
      orderedQty: Q(i.orderedQty),
      unitPrice: Q(i.unitPrice),
      amount: Q(calcLineAmount(i.orderedQty, i.unitPrice)),
      remark: i.remark,
    }));
    const totalAmount = add(...lines.map((l) => l.amount)).toFixed(2);

    let reversedCount = 0;
    await this.prisma.$transaction(async (tx) => {
      const locked = await this.lockOrder(tx, dto.id);
      if (locked.status === PURCHASE_ORDER_STATUS.CANCELLED) {
        throw new BizException(ERR.ORDER.NOT_EDITABLE, '已取消的采购单不可编辑');
      }
      // 乐观锁（B3）：提交时的 updated_at 与服务端不一致 = 已被他人修改
      const fresh = await tx.purchaseOrder.findUniqueOrThrow({
        where: { id: BigInt(dto.id) },
        select: { updatedAt: true },
      });
      if (formatDateTime(fresh.updatedAt) !== dto.expectedUpdatedAt) {
        throw new BizException(ERR.ORDER.NOT_EDITABLE, '单据已被他人修改，请刷新后重试');
      }

      // 冲正重入（B6，方案 A）：部分/全部入库的单编辑时，撤销全部 normal 批次的库存
      // （reverse 流水、批次标 reversed，均价保持撤销时点值——成本向前演进不回溯历史）；
      // 明细行删除重建（receivedQty 清零），单据回到在途，收货流程重新确认。
      if (locked.status !== PURCHASE_ORDER_STATUS.IN_TRANSIT) {
        const receipts = await tx.purchaseReceipt.findMany({
          where: { purchaseOrderId: BigInt(dto.id), status: 'normal' },
          include: { items: true },
        });
        const undoLines = receipts
          .flatMap((rc) =>
            rc.items.map((it) => ({
              receiptId: Number(rc.id),
              productId: Number(it.productId),
              qty: Number(it.qty),
            })),
          )
          .sort((a, b) => a.productId - b.productId);
        for (const l of undoLines) {
          await this.inventory.changeStock(tx, {
            productId: l.productId,
            changeQty: -l.qty,
            bizType: INVENTORY_BIZ_TYPES.REVERSE,
            bizId: l.receiptId,
            operatorId: Number(operator.sub),
            remark: `单据修改冲正（${locked.orderNo}）`,
          });
        }
        for (const rc of receipts) {
          await tx.purchaseReceipt.update({ where: { id: rc.id }, data: { status: 'reversed' } });
        }
        reversedCount = receipts.length;
      }

      await tx.purchaseOrderItem.deleteMany({ where: { purchaseOrderId: BigInt(dto.id) } });
      await tx.purchaseOrder.update({
        where: { id: BigInt(dto.id) },
        data: {
          supplierId: dto.supplierId,
          totalAmount,
          status: 'in_transit',
          orderDate: D(dto.orderDate),
          expectedArrivalDate: dto.expectedArrivalDate ? D(dto.expectedArrivalDate) : null,
          logisticsNo: dto.logisticsNo,
          remark: dto.remark,
          items: { create: lines },
        },
      });
    });
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PURCHASE,
      action: LOG_ACTIONS.PURCHASE_UPDATE,
      targetId: BigInt(dto.id),
      targetDesc: `采购单 ${dto.id}`,
      detail: { totalAmount, lines: lines.length, reversedReceipts: reversedCount },
      ip,
    });
    return this.detail(dto.id);
  }

  async cancel(dto: PurchaseCancelDto, operator: JwtUserPayload, ip: string) {
    await this.prisma.$transaction(async (tx) => {
      const locked = await this.lockOrder(tx, dto.id);
      if (locked.status !== PURCHASE_ORDER_STATUS.IN_TRANSIT) {
        throw new BizException(ERR.ORDER.NOT_CANCELLABLE, '仅未收货的在途采购单可取消');
      }
      await tx.purchaseOrder.update({
        where: { id: BigInt(dto.id) },
        data: {
          status: 'cancelled',
          cancelReason: dto.cancelReason,
          cancelledBy: BigInt(operator.sub),
          cancelledAt: new Date(),
        },
      });
    });
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PURCHASE,
      action: LOG_ACTIONS.PURCHASE_CANCEL,
      targetId: BigInt(dto.id),
      targetDesc: `采购单 ${dto.id}`,
      detail: { cancelReason: dto.cancelReason },
      ip,
    });
    return { success: true as const };
  }

  // ---------------- 货到入库确认（核心） ----------------

  async confirmReceipt(dto: ConfirmReceiptDto, operator: JwtUserPayload, ip: string) {
    // 行金额与运费分摊在事务外预计算（纯函数，不依赖锁内数据）
    const amounts = dto.items.map((i) => calcLineAmount(i.receivedQty, i.unitPrice));
    const subtotal = Number(add(...amounts).toFixed(2));
    const freight = dto.freight ?? 0;
    if (subtotal === 0 && freight > 0) {
      throw new BizException(ERR.MONEY.INVALID, '全部明细为 0 元赠品时运费无法按金额摊销，请调整实收单价或运费记 0');
    }
    const freightShares = freight > 0 ? allocateFreight(freight, amounts) : amounts.map(() => 0);
    const receiptTotal = Number(add(subtotal, freight).toFixed(2));

    let receiptNo = '';
    await this.prisma.$transaction(async (tx) => {
      const locked = await this.lockOrder(tx, dto.purchaseOrderId);
      if (locked.status !== 'in_transit' && locked.status !== 'partial') {
        throw new BizException(ERR.ORDER.NOT_EDITABLE, '该采购单当前状态不可入库确认');
      }
      const poItems = await tx.purchaseOrderItem.findMany({
        where: { purchaseOrderId: BigInt(dto.purchaseOrderId) },
      });
      const itemById = new Map(poItems.map((i) => [Number(i.id), i]));

      // 校验提交行归属并累计实收（允许超收赠品，C3）
      type ConfirmLine = {
        poItem: (typeof poItems)[number];
        productId: number;
        qty: number;
        unitPrice: number;
        amount: number;
        freightShare: number;
      };
      const lines: ConfirmLine[] = dto.items.map((i, idx) => {
        const poItem = itemById.get(i.itemId);
        if (!poItem) throw new BizException(ERR.VALIDATION.FAILED, `入库明细行 ${i.itemId} 不属于该采购单`);
        return {
          poItem,
          productId: Number(poItem.productId),
          qty: i.receivedQty,
          unitPrice: i.unitPrice,
          amount: amounts[idx],
          freightShare: freightShares[idx],
        };
      });
      lines.sort((a, b) => a.productId - b.productId); // 商品 id 序加锁，防并发死锁

      // 生成入库批次
      receiptNo = await nextOrderNo(tx, 'purchase_receipts', 'RK');
      const receipt = await tx.purchaseReceipt.create({
        data: {
          receiptNo,
          purchaseOrderId: BigInt(dto.purchaseOrderId),
          supplierId: locked.supplierId,
          totalAmount: receiptTotal.toFixed(2),
          freight: freight.toFixed(2),
          operatorId: BigInt(operator.sub),
          remark: dto.remark,
          items: {
            create: lines.map((l) => ({
              productId: l.productId,
              qty: Q(l.qty),
              unitPrice: Q(l.unitPrice),
              amount: l.amount.toFixed(2),
            })),
          },
        },
        select: { id: true },
      });

      // 逐商品：锁商品行（均价并发）→ 加库存+流水（B1）→ 均价重算（A3/A6）→ 最近进价联动（C6）
      const today = new Date();
      for (const l of lines) {
        const pRows = await tx.$queryRaw<Array<{ avg_cost: string | null }>>`
          SELECT p.avg_cost::text AS avg_cost
          FROM products p WHERE p.id = ${BigInt(l.productId)} FOR UPDATE
        `;
        if (pRows.length === 0) throw new BizException(ERR.PRODUCT.NOT_FOUND, `商品 ${l.productId} 不存在`);
        const bookQty = await this.currentQty(tx, l.productId);
        const afterQty = bookQty + l.qty;

        await this.inventory.changeStock(tx, {
          productId: l.productId,
          changeQty: l.qty,
          bizType: INVENTORY_BIZ_TYPES.PURCHASE_IN,
          bizId: Number(receipt.id),
          operatorId: Number(operator.sub),
        });

        const newAvg = weightedAvgCost({
          bookQty,
          bookAvgCost: pRows[0].avg_cost == null ? null : Number(pRows[0].avg_cost),
          inboundQty: l.qty,
          inboundAmount: l.amount,
          freightShare: l.freightShare,
        });
        await tx.product.update({
          where: { id: BigInt(l.productId) },
          data: {
            avgCost: newAvg.toFixed(4),
            lastCostPrice: Q(l.unitPrice),
            lastPurchaseDate: today,
            defaultSupplierId: locked.supplierId,
          },
        });
        void afterQty;
      }

      // 累计实收 + 单据状态推进（C2/C3：全部行收齐即完成，允许超收）
      for (const l of lines) {
        await tx.purchaseOrderItem.update({
          where: { id: l.poItem.id },
          data: { receivedQty: Q(Number(l.poItem.receivedQty) + l.qty) },
        });
      }
      const refreshed = await tx.purchaseOrderItem.findMany({
        where: { purchaseOrderId: BigInt(dto.purchaseOrderId) },
        select: { orderedQty: true, receivedQty: true },
      });
      const allDone = refreshed.every((i) => Number(i.receivedQty) >= Number(i.orderedQty));
      await tx.purchaseOrder.update({
        where: { id: BigInt(dto.purchaseOrderId) },
        data: { status: allDone ? 'completed' : 'partial' },
      });
    });

    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PURCHASE,
      action: LOG_ACTIONS.PURCHASE_RECEIPT,
      targetId: BigInt(dto.purchaseOrderId),
      targetDesc: `入库单 ${receiptNo}`,
      detail: { purchaseOrderId: dto.purchaseOrderId, subtotal, freight, lines: dto.items.length },
      ip,
    });
    return { receiptNo };
  }

  /** 免单直入（C5，管理员）：无采购单直接入库，成本/应付/最近进价口径与按单入库一致 */
  async directInbound(dto: DirectInboundDto, operator: JwtUserPayload, ip: string) {
    await this.assertSupplier(dto.supplierId);
    this.assertNoDuplicateProduct(dto.items.map((i) => i.productId));
    const amounts = dto.items.map((i) => calcLineAmount(i.qty, i.unitPrice));
    const subtotal = Number(add(...amounts).toFixed(2));
    const freight = dto.freight ?? 0;
    if (subtotal === 0 && freight > 0) {
      throw new BizException(ERR.MONEY.INVALID, '全部明细为 0 元赠品时运费无法按金额摊销，请调整实收单价或运费记 0');
    }
    const freightShares = freight > 0 ? allocateFreight(freight, amounts) : amounts.map(() => 0);

    let receiptNo = '';
    await this.prisma.$transaction(async (tx) => {
      receiptNo = await nextOrderNo(tx, 'purchase_receipts', 'RK');
      const receipt = await tx.purchaseReceipt.create({
        data: {
          receiptNo,
          supplierId: dto.supplierId,
          totalAmount: Number(add(subtotal, freight).toFixed(2)).toFixed(2),
          freight: freight.toFixed(2),
          operatorId: BigInt(operator.sub),
          remark: dto.remark ?? '免单直入',
          items: {
            create: dto.items.map((i, idx) => ({
              productId: i.productId,
              qty: Q(i.qty),
              unitPrice: Q(i.unitPrice),
              amount: amounts[idx].toFixed(2),
            })),
          },
        },
        select: { id: true },
      });

      const lines = dto.items
        .map((i, idx) => ({ productId: i.productId, qty: i.qty, unitPrice: i.unitPrice, amount: amounts[idx], freightShare: freightShares[idx] }))
        .sort((a, b) => a.productId - b.productId);
      const today = new Date();
      for (const l of lines) {
        const pRows = await tx.$queryRaw<Array<{ avg_cost: string | null }>>`
          SELECT p.avg_cost::text AS avg_cost FROM products p WHERE p.id = ${BigInt(l.productId)} FOR UPDATE
        `;
        if (pRows.length === 0) throw new BizException(ERR.PRODUCT.NOT_FOUND, `商品 ${l.productId} 不存在`);
        const bookQty = await this.currentQty(tx, l.productId);
        await this.inventory.changeStock(tx, {
          productId: l.productId,
          changeQty: l.qty,
          bizType: INVENTORY_BIZ_TYPES.PURCHASE_IN,
          bizId: Number(receipt.id),
          operatorId: Number(operator.sub),
        });
        const newAvg = weightedAvgCost({
          bookQty,
          bookAvgCost: pRows[0].avg_cost == null ? null : Number(pRows[0].avg_cost),
          inboundQty: l.qty,
          inboundAmount: l.amount,
          freightShare: l.freightShare,
        });
        await tx.product.update({
          where: { id: BigInt(l.productId) },
          data: {
            avgCost: newAvg.toFixed(4),
            lastCostPrice: Q(l.unitPrice),
            lastPurchaseDate: today,
            defaultSupplierId: dto.supplierId,
          },
        });
      }
    });

    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PURCHASE,
      action: LOG_ACTIONS.PURCHASE_DIRECT_INBOUND,
      targetDesc: `入库单 ${receiptNo}`,
      detail: { subtotal, freight, lines: dto.items.length },
      ip,
    });
    return { receiptNo };
  }

  // ---------------- 私有 ----------------

  /** 事务内行锁采购单（FOR UPDATE），返回锁内状态、供应商与单号 */
  private async lockOrder(tx: Tx, id: number): Promise<{ status: string; supplierId: bigint; orderNo: string }> {
    const rows = await tx.$queryRaw<Array<{ status: string; supplier_id: bigint; order_no: string }>>`
      SELECT status::text AS status, supplier_id, order_no
      FROM purchase_orders WHERE id = ${BigInt(id)} FOR UPDATE
    `;
    if (rows.length === 0) throw new BizException(ERR.ORDER.NOT_EDITABLE, '采购单不存在或已被删除');
    return { status: rows[0].status, supplierId: rows[0].supplier_id, orderNo: rows[0].order_no };
  }

  /** 锁内读当前结存（无库存行视为 0） */
  private async currentQty(tx: Tx, productId: number): Promise<number> {
    const rows = await tx.$queryRaw<Array<{ qty: string | null }>>`
      SELECT i.qty::text AS qty FROM inventories i WHERE i.product_id = ${BigInt(productId)} FOR UPDATE
    `;
    return rows.length === 0 || rows[0].qty == null ? 0 : Number(rows[0].qty);
  }

  private async assertSupplier(supplierId: number) {
    const s = await this.prisma.supplier.findUnique({ where: { id: BigInt(supplierId) }, select: { id: true } });
    if (!s) throw new BizException(ERR.PARTNER.SUPPLIER_NOT_FOUND, '所选供应商不存在');
  }

  private assertNoDuplicateProduct(productIds: number[]) {
    if (new Set(productIds).size !== productIds.length) {
      throw new BizException(ERR.VALIDATION.FAILED, '明细中存在重复商品，请合并同商品行');
    }
  }

  private toDto(row: OrderRow) {
    return {
      id: Number(row.id),
      orderNo: row.orderNo,
      supplierId: Number(row.supplierId),
      supplierName: row.supplier.name,
      status: row.status,
      totalAmount: Number(row.totalAmount),
      freight: Number(row.freight),
      orderDate: formatDate(row.orderDate),
      expectedArrivalDate: row.expectedArrivalDate ? formatDate(row.expectedArrivalDate) : null,
      logisticsNo: row.logisticsNo,
      cancelReason: row.cancelReason,
      remark: row.remark,
      creatorName: row.creator.name,
      createdAt: formatDateTime(row.createdAt),
      updatedAt: formatDateTime(row.updatedAt),
      canEdit: row.status !== PURCHASE_ORDER_STATUS.CANCELLED,
      canConfirm: row.status === PURCHASE_ORDER_STATUS.IN_TRANSIT || row.status === PURCHASE_ORDER_STATUS.PARTIAL,
      canCancel: row.status === PURCHASE_ORDER_STATUS.IN_TRANSIT,
      items: row.items.map((i) => ({
        id: Number(i.id),
        productId: Number(i.productId),
        productName: i.product.name,
        productCode: i.product.code,
        spec: i.product.spec,
        unitName: i.product.unit?.name ?? null,
        orderedQty: Number(i.orderedQty),
        unitPrice: Number(i.unitPrice),
        amount: Number(i.amount),
        receivedQty: Number(i.receivedQty),
        remark: i.remark,
      })),
      receipts: row.receipts.map((rc) => ({
        id: Number(rc.id),
        receiptNo: rc.receiptNo,
        totalAmount: Number(rc.totalAmount),
        freight: Number(rc.freight),
        status: rc.status,
        operatorName: rc.operator.name,
        remark: rc.remark,
        createdAt: formatDateTime(rc.createdAt),
        items: rc.items.map((ri) => ({
          productId: Number(ri.productId),
          productName: ri.product.name,
          qty: Number(ri.qty),
          unitPrice: Number(ri.unitPrice),
          amount: Number(ri.amount),
        })),
      })),
    };
  }
}
