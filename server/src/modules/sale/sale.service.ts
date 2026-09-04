import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma-client/client.js';
import {
  ERR,
  INVENTORY_BIZ_TYPES,
  LOG_ACTIONS,
  LOG_MODULES,
} from '@butler/api-contracts';
import type {
  SalesCancelDto,
  SalesCreateDto,
  SalesExecuteDto,
  SalesListQuery,
  SalesUpdateDto,
} from '@butler/api-contracts';
import { PrismaService } from '../prisma/prisma.service.js';
import { InventoryService } from '../inventory/inventory.service.js';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { nextOrderNo, isUniqueConflict } from '../../common/utils/order-no.js';
import { add, lineAmount, round2, dec, moneyText, qtyText, costText, type DecInput } from '../../common/utils/money.js';
import { formatDate, formatDateTime } from '../../common/utils/date.js';
import { OperationLogService } from '../system/operation-log.service.js';
import { FundService } from '../fund/fund.service.js';
import { FundLedgerService } from '../fund/fund-ledger.service.js';
import { SaleOutboundService, type SaleOutboundLine } from './sale-outbound.service.js';
import { settlePayment } from './sale-payment.rules.js';
import type { JwtUserPayload } from '../auth/auth.decorators.js';

/**
 * 销售模块（REQUIREMENTS 3.3 / 5.2 / 规则 D 组）：
 * - 即时开单（completed）：单事务 = 锁单出号 → 最低售价校验（D4）→ 逐商品（id 序）
 *   锁商品行读均价快照 → changeStock 扣库存（sale_out，不足拦截 D2）→ 成本快照（A4）
 * - 预开单（pending）：不动库存不记账，执行出库时走同一出库管道（D1）
 * - 赊账/部分收款必须选客户（D3）；应收差额 = total - paid，推导归 M5
 * - 编辑：pending 自由改；completed 自动冲正重出（reverse 回加库存 → 按新明细立即重出，
 *   新 cost 快照按重出时点，成本向前演进——与采购冲正同口径）
 * - 作废（管理员 sale.void）：completed 整单回滚库存（reverse）；pending 直接取消
 */

type Tx = Prisma.TransactionClient;

const Q = (n: DecInput) => round2(n).toFixed(2);
const D = (s: string) => new Date(s);


@Injectable()
export class SaleService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryService,
    private readonly opLog: OperationLogService,
    private readonly fund: FundService,
    private readonly ledger: FundLedgerService,
    private readonly outboundSvc: SaleOutboundService,
  ) {}

  // ---------------- 查询 ----------------

  async list(query: SalesListQuery) {
    const where = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.keyword
        ? {
            OR: [
              { orderNo: { contains: query.keyword } },
              { customer: { name: { contains: query.keyword } } },
            ],
          }
        : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.salesOrder.findMany({
        where,
        include: { customer: { select: { name: true } }, creator: { select: { name: true } } },
        orderBy: [{ saleDate: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.salesOrder.count({ where }),
    ]);
    return {
      list: rows.map((r) => ({
        id: Number(r.id),
        orderNo: r.orderNo,
        customerId: r.customerId != null ? Number(r.customerId) : null,
        customerName: r.customer?.name ?? null,
        status: r.status,
        totalAmount: moneyText(r.totalAmount),
        paidAmount: moneyText(r.paidAmount),
        paymentMethod: r.paymentMethod,
        paymentStatus: r.paymentStatus,
        saleDate: formatDate(r.saleDate),
        completedAt: r.completedAt ? formatDateTime(r.completedAt) : null,
        cancelReason: r.cancelReason,
        remark: r.remark,
        creatorName: r.creator.name,
        createdAt: formatDateTime(r.createdAt),
        updatedAt: formatDateTime(r.updatedAt),
        canEdit: r.status !== 'cancelled',
        canExecute: r.status === 'pending',
        canCancel: r.status !== 'cancelled',
        items: undefined,
      })),
      total,
    };
  }

  async detail(id: number, canSeeCost: boolean) {
    const row = await this.prisma.salesOrder.findUnique({
      where: { id: BigInt(id) },
      include: {
        customer: { select: { name: true } },
        creator: { select: { name: true } },
        items: {
          include: { product: { include: { unit: { select: { name: true } } } } },
          orderBy: { id: 'asc' },
        },
      },
    });
    if (!row) throw new BizException(ERR.ORDER.NOT_EDITABLE, '销售单不存在或已被删除');
    // 已退数量（D7：原单不改状态，"已退 X 件"由退换货单聚合；仅计有效单）
    const agg = await this.prisma.saleReturnItem.aggregate({
      where: {
        direction: 'in',
        returnOrder: { salesOrderId: BigInt(id), status: 'completed' },
      },
      _sum: { qty: true },
    });
    const dto = this.toDto(row, canSeeCost) as ReturnType<SaleService['toDto']> & { returnedQty: string };
    dto.returnedQty = qtyText(agg._sum.qty ?? 0);
    return dto;
  }

  // ---------------- 开单 ----------------

  async create(dto: SalesCreateDto, operator: JwtUserPayload, ip: string) {
    const lines = await this.buildLines(dto.items);
    const totalAmount = this.computeTotal(lines);
    const { paidAmount, paymentStatus } = settlePayment({
      method: dto.paymentMethod,
      paidInput: dto.paidAmount,
      total: totalAmount,
      hasCustomer: dto.customerId != null,
    });

    let lastErr: unknown = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const row = await this.prisma.$transaction(async (tx) => {
          const orderNo = await nextOrderNo(tx, 'sales_orders', 'XS');
          const created = await tx.salesOrder.create({
            data: {
              orderNo,
              customerId: dto.customerId != null ? BigInt(dto.customerId) : null,
              status: dto.targetStatus,
              totalAmount,
              paidAmount: Q(paidAmount),
              paymentMethod: dto.paymentMethod,
              paymentStatus,
              saleDate: D(dto.saleDate),
              completedAt: dto.targetStatus === 'completed' ? new Date() : null,
              remark: dto.remark,
              creatorId: BigInt(operator.sub),
              items: {
                create: lines.map((l) => ({
                  productId: l.productId,
                  qty: Q(l.qty),
                  unitPrice: Q(l.unitPrice),
                  discountRate: l.discountRate.toFixed(2),
                  amount: l.amount,
                  remark: l.remark,
                })),
              },
            },
          });
          if (dto.targetStatus === 'completed') {
            await this.outboundSvc.outbound(tx, Number(created.id), lines, Number(operator.sub));
            // 现结收款经资金记账唯一入口写入流水并 FIFO 重算（3.5/E5）
            if (dto.customerId != null && dec(paidAmount).gt(0)) {
              await this.ledger.recordSettlement(tx, {
                orderNo,
                customerId: dto.customerId,
                amount: paidAmount,
                method: dto.paymentMethod,
                bizDate: dto.saleDate,
                operatorId: Number(operator.sub),
              });
            }
          }
          return created;
        });
        await this.opLog.log({
          userId: BigInt(operator.sub),
          username: operator.username,
          module: LOG_MODULES.SALE,
          action: LOG_ACTIONS.SALES_CREATE,
          targetId: row.id,
          targetDesc: `销售单 ${row.orderNo}`,
          detail: { totalAmount, paidAmount, targetStatus: dto.targetStatus, lines: lines.length },
          ip,
        });
        return this.detail(Number(row.id), this.canSeeCost(operator));
      } catch (e) {
        lastErr = e;
        if (!isUniqueConflict(e)) throw e;
      }
    }
    throw lastErr;
  }

  // ---------------- 执行出库（待出库 → 已出库） ----------------

  async execute(dto: SalesExecuteDto, operator: JwtUserPayload, ip: string) {
    await this.prisma.$transaction(async (tx) => {
      const order = await this.lockOrder(tx, dto.id);
      if (order.status !== 'pending') {
        throw new BizException(ERR.ORDER.NOT_EDITABLE, '仅待出库单可执行出库');
      }
      const items = await tx.salesOrderItem.findMany({
        where: { salesOrderId: BigInt(dto.id) },
        orderBy: { productId: 'asc' },
      });
      const lines: SaleOutboundLine[] = items.map((i) => ({
        productId: Number(i.productId),
        qty: qtyText(i.qty),
        unitPrice: moneyText(i.unitPrice),
        discountRate: Number(i.discountRate),
        amount: moneyText(i.amount),
        remark: i.remark,
      }));
      await this.outboundSvc.outbound(tx, dto.id, lines, Number(operator.sub));
      await tx.salesOrder.update({
        where: { id: BigInt(dto.id) },
        data: { status: 'completed', completedAt: new Date() },
      });
      // 执行出库产生应收与现结收款（3.5/E5）
      if (order.customerId != null) {
        await this.ledger.recordSettlement(tx, {
          orderNo: order.orderNo,
          customerId: Number(order.customerId),
          amount: order.paidAmount,
          method: order.paymentMethod,
          bizDate: formatDate(order.saleDate),
          operatorId: Number(operator.sub),
        });
        await this.ledger.recalcCustomerOrders(tx, Number(order.customerId));
      }
    });
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.SALE,
      action: LOG_ACTIONS.SALES_EXECUTE,
      targetId: BigInt(dto.id),
      targetDesc: `销售单 ${dto.id} 执行出库`,
      ip,
    });
    return this.detail(dto.id, this.canSeeCost(operator));
  }

  // ---------------- 编辑（pending 自由改；completed 冲正重出） ----------------

  async update(dto: SalesUpdateDto, operator: JwtUserPayload, ip: string) {
    const lines = await this.buildLines(dto.items);
    const totalAmount = this.computeTotal(lines);
    const { paidAmount, paymentStatus } = settlePayment({
      method: dto.paymentMethod,
      paidInput: dto.paidAmount,
      total: totalAmount,
      hasCustomer: dto.customerId != null,
    });

    let reversedCount = 0;
    await this.prisma.$transaction(async (tx) => {
      const locked = await this.lockOrder(tx, dto.id);
      if (locked.status === 'cancelled') {
        throw new BizException(ERR.ORDER.NOT_EDITABLE, '已作废的销售单不可编辑');
      }
      const fresh = await tx.salesOrder.findUniqueOrThrow({
        where: { id: BigInt(dto.id) },
        select: { updatedAt: true },
      });
      if (formatDateTime(fresh.updatedAt) !== dto.expectedUpdatedAt) {
        throw new BizException(ERR.ORDER.NOT_EDITABLE, '单据已被他人修改，请刷新后重试');
      }

      // 已出库单：冲正重出（成本向前演进，reverse 回加库存后立即按新明细重出并取新成本快照）
      const wasCompleted = locked.status === 'completed';
      if (wasCompleted) {
        // 旧现结流水随冲正删除，按新实收重建
        await this.ledger.deleteSettlements(tx, locked.orderNo);
        const items = await tx.salesOrderItem.findMany({
          where: { salesOrderId: BigInt(dto.id) },
          orderBy: { productId: 'asc' },
        });
        for (const i of items) {
          await this.inventory.changeStock(tx, {
            productId: Number(i.productId),
            changeQty: i.qty,
            bizType: INVENTORY_BIZ_TYPES.REVERSE,
            bizId: dto.id,
            operatorId: Number(operator.sub),
            remark: '单据修改冲正重出',
          });
        }
        reversedCount = items.length;
      }

      await tx.salesOrderItem.deleteMany({ where: { salesOrderId: BigInt(dto.id) } });
      await tx.salesOrder.update({
        where: { id: BigInt(dto.id) },
        data: {
          customerId: dto.customerId != null ? BigInt(dto.customerId) : null,
          totalAmount,
          paidAmount: Q(paidAmount),
          paymentStatus,
          paymentMethod: dto.paymentMethod,
          saleDate: D(dto.saleDate),
          remark: dto.remark,
          items: {
            create: lines.map((l) => ({
              productId: l.productId,
              qty: Q(l.qty),
              unitPrice: Q(l.unitPrice),
              discountRate: l.discountRate.toFixed(2),
              amount: l.amount,
              remark: l.remark,
            })),
          },
        },
      });

      // 已出库单冲正重出：按新明细立即重新出库（写新成本快照，A4）
      if (wasCompleted) {
        await this.outboundSvc.outbound(tx, dto.id, lines, Number(operator.sub));
        if (dto.customerId != null && dec(paidAmount).gt(0)) {
          await this.ledger.recordSettlement(tx, {
            orderNo: locked.orderNo,
            customerId: dto.customerId,
            amount: paidAmount,
            method: dto.paymentMethod,
            bizDate: dto.saleDate,
            operatorId: Number(operator.sub),
          });
        }
      }
      if (dto.customerId != null) {
        await this.ledger.recalcCustomerOrders(tx, dto.customerId);
      }
    });
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.SALE,
      action: LOG_ACTIONS.SALES_UPDATE,
      targetId: BigInt(dto.id),
      targetDesc: `销售单 ${dto.id}`,
      detail: { totalAmount, lines: lines.length, reversedLines: reversedCount },
      ip,
    });
    return this.detail(dto.id, this.canSeeCost(operator));
  }

  // ---------------- 作废（管理员） ----------------

  async cancel(dto: SalesCancelDto, operator: JwtUserPayload, ip: string) {
    await this.prisma.$transaction(async (tx) => {
      const locked = await this.lockOrder(tx, dto.id);
      if (locked.status === 'cancelled') {
        throw new BizException(ERR.ORDER.NOT_CANCELLABLE, '该销售单已作废');
      }
      if (locked.status === 'completed') {
        const items = await tx.salesOrderItem.findMany({
          where: { salesOrderId: BigInt(dto.id) },
          orderBy: { productId: 'asc' },
        });
        for (const i of items) {
          await this.inventory.changeStock(tx, {
            productId: Number(i.productId),
            changeQty: i.qty,
            bizType: INVENTORY_BIZ_TYPES.REVERSE,
            bizId: dto.id,
            operatorId: Number(operator.sub),
            remark: '销售单作废回滚',
          });
        }
      }
      await tx.salesOrder.update({
        where: { id: BigInt(dto.id) },
        data: {
          status: 'cancelled',
          cancelReason: dto.cancelReason,
          cancelledBy: BigInt(operator.sub),
          cancelledAt: new Date(),
        },
      });
      // 作废冲掉该单现结收款并重算客户其余单据（应收回滚）
      await this.ledger.deleteSettlements(tx, locked.orderNo);
      if (locked.customerId != null) {
        await this.ledger.recalcCustomerOrders(tx, Number(locked.customerId));
      }
    });
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.SALE,
      action: LOG_ACTIONS.SALES_CANCEL,
      targetId: BigInt(dto.id),
      targetDesc: `销售单 ${dto.id}`,
      detail: { cancelReason: dto.cancelReason },
      ip,
    });
    return { success: true as const };
  }

  // ---------------- 私有 ----------------



  private canSeeCost(operator: JwtUserPayload): boolean {
    return (operator.permissions ?? []).includes('product.cost');
  }

  /** 事务内行锁销售单 */
  private async lockOrder(
    tx: Tx,
    id: number,
  ): Promise<{ status: string; orderNo: string; customerId: bigint | null; paidAmount: string; paymentMethod: string; saleDate: Date }> {
    const rows = await tx.$queryRaw<
      Array<{ status: string; order_no: string; customer_id: bigint | null; paid_amount: string; payment_method: string; sale_date: Date }>
    >`
      SELECT status::text AS status, order_no, customer_id, paid_amount::text AS paid_amount, payment_method::text AS payment_method, sale_date
      FROM sales_orders WHERE id = ${BigInt(id)} FOR UPDATE
    `;
    if (rows.length === 0) throw new BizException(ERR.ORDER.NOT_EDITABLE, '销售单不存在或已被删除');
    const r = rows[0];
    return {
      status: r.status,
      orderNo: r.order_no,
      customerId: r.customer_id,
      paidAmount: r.paid_amount,
      paymentMethod: r.payment_method,
      saleDate: r.sale_date,
    };
  }

  /** 折算行金额（9.10：行金额唯一取整点）；折后价低于最低售价拦截（D4）。
   *  qty/unitPrice 为契约 canonical 文本，出口 SaleOutboundLine 金额字段均为 canonical 文本 */
  private async buildLines(
    items: Array<{ productId: number; qty: string; unitPrice: string; discountRate: number; remark: string | null }>,
  ): Promise<SaleOutboundLine[]> {
    if (new Set(items.map((i) => i.productId)).size !== items.length) {
      throw new BizException(ERR.VALIDATION.FAILED, '明细中存在重复商品，请合并同商品行');
    }
    const products = await this.prisma.product.findMany({
      where: { id: { in: items.map((i) => BigInt(i.productId)) } },
      select: { id: true, name: true, minSalePrice: true },
    });
    const byId = new Map(products.map((p) => [Number(p.id), p]));
    return items.map((i) => {
      const p = byId.get(i.productId);
      if (!p) throw new BizException(ERR.PRODUCT.NOT_FOUND, `商品 ${i.productId} 不存在`);
      if (p.minSalePrice != null && dec(i.unitPrice).lt(dec(p.minSalePrice))) {
        throw new BizException(
          ERR.VALIDATION.FAILED,
          `商品「${p.name}」成交价 ${moneyText(i.unitPrice)} 低于最低售价 ${moneyText(p.minSalePrice)}`,
        );
      }
      return {
        productId: i.productId,
        qty: i.qty,
        unitPrice: i.unitPrice,
        discountRate: i.discountRate,
        amount: moneyText(lineAmount(i.unitPrice, i.qty)),
        remark: i.remark,
      };
    });
  }

  private computeTotal(lines: SaleOutboundLine[]): string {
    return add(...lines.map((l) => l.amount)).toFixed(2);
  }

  /**
   * 收款结算（D3）：赊账（credit）= paid 强制 0 且必须选客户；
   * 实收 0 且非赊账 → 视为现结收清；实收不足合计 → 部分收款（需选客户，差额挂应收）；
   * 实收超合计按收清处理（让利走改价，不收超出金额）。
   */

  private toDto(
    row: Prisma.SalesOrderGetPayload<{
      include: {
        customer: { select: { name: true } };
        creator: { select: { name: true } };
        items: { include: { product: { include: { unit: { select: { name: true } } } } } };
      };
    }>,
    canSeeCost: boolean,
  ) {
    return {
      id: Number(row.id),
      orderNo: row.orderNo,
      customerId: row.customerId != null ? Number(row.customerId) : null,
      customerName: row.customer?.name ?? null,
      status: row.status,
      totalAmount: moneyText(row.totalAmount),
      paidAmount: moneyText(row.paidAmount),
      paymentMethod: row.paymentMethod,
      paymentStatus: row.paymentStatus,
      saleDate: formatDate(row.saleDate),
      completedAt: row.completedAt ? formatDateTime(row.completedAt) : null,
      cancelReason: row.cancelReason,
      remark: row.remark,
      creatorName: row.creator.name,
      createdAt: formatDateTime(row.createdAt),
      updatedAt: formatDateTime(row.updatedAt),
      canEdit: row.status !== 'cancelled',
      canExecute: row.status === 'pending',
      canCancel: row.status !== 'cancelled',
      items: row.items.map((i) => ({
        id: Number(i.id),
        productId: Number(i.productId),
        productName: i.product.name,
        productCode: i.product.code,
        spec: i.product.spec,
        unitName: i.product.unit?.name ?? null,
        qty: qtyText(i.qty),
        unitPrice: moneyText(i.unitPrice),
        discountRate: Number(i.discountRate),
        costPrice: canSeeCost && i.costPrice != null ? costText(i.costPrice) : null,
        amount: moneyText(i.amount),
        remark: i.remark,
      })),
    };
  }
}
