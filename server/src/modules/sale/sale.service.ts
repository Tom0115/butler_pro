import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma-client/client.js';
import {
  ERR,
  INVENTORY_BIZ_TYPES,
  LOG_ACTIONS,
  LOG_MODULES,
  PAYMENT_METHODS,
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
import { add, lineAmount } from '../../common/utils/money.js';
import { formatDate, formatDateTime } from '../../common/utils/date.js';
import { OperationLogService } from '../system/operation-log.service.js';
import { FundService, SETTLE_MARK } from '../fund/fund.service.js';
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

const Q = (n: number) => n.toFixed(2);
const D = (s: string) => new Date(s);

/** 出库/冲正用行（金额已按 9.10 口径折算） */
interface OutboundLine {
  productId: number;
  qty: number;
  unitPrice: number;
  discountRate: number;
  amount: number;
  remark: string | null;
}

@Injectable()
export class SaleService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryService,
    private readonly opLog: OperationLogService,
    private readonly fund: FundService,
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
        totalAmount: Number(r.totalAmount),
        paidAmount: Number(r.paidAmount),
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
        returnedQty: 0, // 列表行不含已退聚合（仅详情返回）；契约字段需占位
        items: [],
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
    const dto = this.toDto(row, canSeeCost) as ReturnType<SaleService['toDto']> & { returnedQty: number };
    dto.returnedQty = Number(agg._sum.qty ?? 0);
    return dto;
  }

  // ---------------- 开单 ----------------

  async create(dto: SalesCreateDto, operator: JwtUserPayload, ip: string) {
    const lines = await this.buildLines(dto.items);
    const totalAmount = this.computeTotal(lines);
    const { paidAmount, paymentStatus } = this.settlePayment(dto.paymentMethod, dto.paidAmount, totalAmount, dto.customerId);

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
                  amount: l.amount.toFixed(2),
                  remark: l.remark,
                })),
              },
            },
          });
          if (dto.targetStatus === 'completed') {
            await this.outbound(tx, Number(created.id), lines, Number(operator.sub));
            // 现结收款写入流水（3.5），FIFO 重算该客户全部单据状态（E5）
            if (dto.customerId != null && paidAmount > 0) {
              await this.createSettlePayment(tx, {
                orderNo,
                customerId: dto.customerId,
                amount: paidAmount,
                method: dto.paymentMethod,
                saleDate: dto.saleDate,
                operatorId: Number(operator.sub),
              });
              await this.fund.recalcCustomerOrders(tx, dto.customerId);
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
      const lines: OutboundLine[] = items.map((i) => ({
        productId: Number(i.productId),
        qty: Number(i.qty),
        unitPrice: Number(i.unitPrice),
        discountRate: Number(i.discountRate),
        amount: Number(i.amount),
        remark: i.remark,
      }));
      await this.outbound(tx, dto.id, lines, Number(operator.sub));
      await tx.salesOrder.update({
        where: { id: BigInt(dto.id) },
        data: { status: 'completed', completedAt: new Date() },
      });
      // 执行出库产生应收与现结收款（3.5）
      if (order.customerId != null && Number(order.paidAmount) > 0) {
        await this.createSettlePayment(tx, {
          orderNo: order.orderNo,
          customerId: Number(order.customerId),
          amount: Number(order.paidAmount),
          method: order.paymentMethod,
          saleDate: formatDate(order.saleDate),
          operatorId: Number(operator.sub),
        });
      }
      if (order.customerId != null) {
        await this.fund.recalcCustomerOrders(tx, Number(order.customerId));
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
    const { paidAmount, paymentStatus } = this.settlePayment(
      dto.paymentMethod,
      dto.paidAmount,
      totalAmount,
      dto.customerId,
    );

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
        await this.deleteSettlePayments(tx, locked.orderNo);
        const items = await tx.salesOrderItem.findMany({
          where: { salesOrderId: BigInt(dto.id) },
          orderBy: { productId: 'asc' },
        });
        for (const i of items) {
          await this.inventory.changeStock(tx, {
            productId: Number(i.productId),
            changeQty: Number(i.qty),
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
              amount: l.amount.toFixed(2),
              remark: l.remark,
            })),
          },
        },
      });

      // 已出库单冲正重出：按新明细立即重新出库（写新成本快照，A4）
      if (wasCompleted) {
        await this.outbound(tx, dto.id, lines, Number(operator.sub));
        if (dto.customerId != null && paidAmount > 0) {
          await this.createSettlePayment(tx, {
            orderNo: locked.orderNo,
            customerId: dto.customerId,
            amount: paidAmount,
            method: dto.paymentMethod,
            saleDate: dto.saleDate,
            operatorId: Number(operator.sub),
          });
        }
      }
      if (dto.customerId != null) {
        await this.fund.recalcCustomerOrders(tx, dto.customerId);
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
            changeQty: Number(i.qty),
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
      await this.deleteSettlePayments(tx, locked.orderNo);
      if (locked.customerId != null) {
        await this.fund.recalcCustomerOrders(tx, Number(locked.customerId));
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

  /**
   * 开单现结收款写入收付款流水（3.5"开单顺手登记付款"）：remark 规范
   * `销售单现结:<orderNo>`，FIFO 推导时直冲本单。仅已出库单且有客户时产生。
   */
  private async createSettlePayment(
    tx: Tx,
    args: { orderNo: string; customerId: number; amount: number; method: string; saleDate: string; operatorId: number },
  ): Promise<void> {
    if (args.amount <= 0) return;
    await tx.paymentRecord.create({
      data: {
        paymentNo: await nextOrderNo(tx, 'payment_records', 'SK'),
        type: 'receipt',
        customerId: BigInt(args.customerId),
        amount: Q(args.amount),
        paymentMethod: args.method as 'cash' | 'wechat' | 'alipay' | 'bank',
        bizDate: new Date(args.saleDate),
        remark: `${SETTLE_MARK}${args.orderNo}`,
        creatorId: BigInt(args.operatorId),
      },
    });
  }

  /** 删除指定单号的现结流水（编辑冲正重出/作废时同步） */
  private async deleteSettlePayments(tx: Tx, orderNo: string): Promise<void> {
    await tx.paymentRecord.deleteMany({
      where: { remark: { startsWith: `${SETTLE_MARK}${orderNo}` } },
    });
  }


  private canSeeCost(operator: JwtUserPayload): boolean {
    return (operator.permissions ?? []).includes('product.cost');
  }

  /** 事务内行锁销售单 */
  private async lockOrder(
    tx: Tx,
    id: number,
  ): Promise<{ status: string; orderNo: string; customerId: bigint | null; paidAmount: number; paymentMethod: string; saleDate: Date }> {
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
      paidAmount: Number(r.paid_amount),
      paymentMethod: r.payment_method,
      saleDate: r.sale_date,
    };
  }

  /** 折算行金额（9.10：行金额唯一取整点）；折后价低于最低售价拦截（D4） */
  private async buildLines(
    items: Array<{ productId: number; qty: number; unitPrice: number; discountRate: number; remark: string | null }>,
  ): Promise<OutboundLine[]> {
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
      if (
        p.minSalePrice != null &&
        i.unitPrice < Number(p.minSalePrice) - 1e-9
      ) {
        throw new BizException(
          ERR.VALIDATION.FAILED,
          `商品「${p.name}」成交价 ${i.unitPrice.toFixed(2)} 低于最低售价 ${Number(p.minSalePrice).toFixed(2)}`,
        );
      }
      return {
        productId: i.productId,
        qty: i.qty,
        unitPrice: i.unitPrice,
        discountRate: i.discountRate,
        amount: Number(lineAmount(i.unitPrice, i.qty).toFixed(2)),
        remark: i.remark,
      };
    });
  }

  private computeTotal(lines: OutboundLine[]): string {
    return add(...lines.map((l) => l.amount)).toFixed(2);
  }

  /**
   * 收款结算（D3）：赊账（credit）= paid 强制 0 且必须选客户；
   * 实收 0 且非赊账 → 视为现结收清；实收不足合计 → 部分收款（需选客户，差额挂应收）；
   * 实收超合计按收清处理（让利走改价，不收超出金额）。
   */
  private settlePayment(
    method: SalesCreateDto['paymentMethod'],
    paidInput: number,
    totalAmount: string,
    customerId: number | null,
  ): { paidAmount: number; paymentStatus: 'unpaid' | 'partial' | 'paid' } {
    const total = Number(totalAmount);
    let paid = method === PAYMENT_METHODS.CREDIT ? 0 : paidInput;
    if (paidInput === 0 && method !== PAYMENT_METHODS.CREDIT) {
      paid = total;
    }
    if (paid > total) paid = total;
    if ((method === PAYMENT_METHODS.CREDIT || paid < total) && customerId == null) {
      throw new BizException(ERR.VALIDATION.FAILED, '赊账或部分收款必须先选择客户');
    }
    const paymentStatus = paid >= total ? 'paid' : paid > 0 ? 'partial' : 'unpaid';
    return { paidAmount: paid, paymentStatus };
  }

  /**
   * 出库管道（B1）：调用方处于事务内。逐商品（id 序）锁商品行读均价 → 扣库存（不足拦截）
   * → 回写该行成本快照（A4）。快照写入依赖行 id，故仅用于"单据行已存在"的场景。
   */
  private async outbound(tx: Tx, orderId: number, lines: OutboundLine[], operatorId: number): Promise<void> {
    const rows = await tx.salesOrderItem.findMany({
      where: { salesOrderId: BigInt(orderId) },
      select: { id: true, productId: true },
    });
    const rowIdByProduct = new Map<number, bigint>();
    for (const r of rows) rowIdByProduct.set(Number(r.productId), r.id);

    for (const l of lines) {
      const pRows = await tx.$queryRaw<Array<{ avg_cost: string | null }>>`
        SELECT p.avg_cost::text AS avg_cost FROM products p WHERE p.id = ${BigInt(l.productId)} FOR UPDATE
      `;
      const avgCost = pRows[0]?.avg_cost == null ? null : Number(pRows[0].avg_cost);
      await this.inventory.changeStock(tx, {
        productId: l.productId,
        changeQty: -l.qty,
        bizType: INVENTORY_BIZ_TYPES.SALE_OUT,
        bizId: orderId,
        operatorId,
      });
      const rowId = rowIdByProduct.get(l.productId);
      if (rowId != null) {
        await tx.salesOrderItem.update({
          where: { id: rowId },
          data: { costPrice: avgCost == null ? null : avgCost.toFixed(4) },
        });
      }
    }
  }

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
      totalAmount: Number(row.totalAmount),
      paidAmount: Number(row.paidAmount),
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
        qty: Number(i.qty),
        unitPrice: Number(i.unitPrice),
        discountRate: Number(i.discountRate),
        costPrice: canSeeCost && i.costPrice != null ? Number(i.costPrice) : null,
        amount: Number(i.amount),
        remark: i.remark,
      })),
    };
  }
}
