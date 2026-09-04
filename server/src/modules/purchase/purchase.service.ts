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
  PurchaseCancelDto,
  PurchaseCreateDto,
  PurchaseListQuery,
  PurchaseUpdateDto,
} from '@butler/api-contracts';
import { PrismaService } from '../prisma/prisma.service.js';
import { InventoryService } from '../inventory/inventory.service.js';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { nextOrderNo, isUniqueConflict } from '../../common/utils/order-no.js';
import { add, round2, neg, moneyText, qtyText, type DecInput } from '../../common/utils/money.js';
import { formatDate, formatDateTime } from '../../common/utils/date.js';
import { calcLineAmount } from './purchase-calc.js';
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

const Q = (n: DecInput) => round2(n).toFixed(2);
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
        totalAmount: moneyText(r.totalAmount),
        freight: moneyText(r.freight),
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
      amount: calcLineAmount(i.orderedQty, i.unitPrice),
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
      amount: calcLineAmount(i.orderedQty, i.unitPrice),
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
              qty: it.qty,
            })),
          )
          .sort((a, b) => a.productId - b.productId);
        for (const l of undoLines) {
          await this.inventory.changeStock(tx, {
            productId: l.productId,
            changeQty: neg(l.qty),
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
      totalAmount: moneyText(row.totalAmount),
      freight: moneyText(row.freight),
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
        orderedQty: qtyText(i.orderedQty),
        unitPrice: moneyText(i.unitPrice),
        amount: moneyText(i.amount),
        receivedQty: qtyText(i.receivedQty),
        remark: i.remark,
      })),
      receipts: row.receipts.map((rc) => ({
        id: Number(rc.id),
        receiptNo: rc.receiptNo,
        totalAmount: moneyText(rc.totalAmount),
        freight: moneyText(rc.freight),
        status: rc.status,
        operatorName: rc.operator.name,
        remark: rc.remark,
        createdAt: formatDateTime(rc.createdAt),
        items: rc.items.map((ri) => ({
          productId: Number(ri.productId),
          productName: ri.product.name,
          qty: qtyText(ri.qty),
          unitPrice: moneyText(ri.unitPrice),
          amount: moneyText(ri.amount),
        })),
      })),
    };
  }
}
