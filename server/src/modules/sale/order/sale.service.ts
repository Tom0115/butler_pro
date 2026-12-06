import { Injectable } from '@nestjs/common';
import {
  ERR,
  INVENTORY_BIZ_TYPES,
  LOG_ACTIONS,
  SALES_ORDER_STATUS,
  SETTLEMENT,
  type Settlement,
  type SalesCancelDto,
  type SalesCreateDto,
  type SalesUpdateDto,
} from '@butler/api-contracts';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { InventoryService } from '../../inventory/stock/inventory.service.js';
import { withWriteTx } from '../../../common/db/write-tx.js';
import { ORDER_VERSION_CONFLICT, saleFkGuard } from '../sale-guard.js';
import { nextOrderNo } from '../sale-order-no.js';
import { buildSaleLines } from '../sale-line.js';
import { lockSaleProducts } from '../sale-shared.js';
import { OperationLogService } from '../../system/operation-log.service.js';
import { SaleQueryService } from './sale-query.service.js';
import { type AuthUser } from '../../auth/auth.decorators.js';
import { assertCustomerEnabled, lockCustomerRow } from '../../customer/customer-lock.js';
import {
  lockEditableSaleOrder,
  logSaleAction,
  reverseSaleStock,
  saleOrderCommonData,
} from './sale-write.js';
import { calculateSaleOrderTotals, sumSaleQty } from '../sale-plan.js';
import { negateQuantity } from '@butler/money-kernel';
import { toDbId } from '../../../common/utils/wire-id.js';

export interface SaleOutboundLine {
  productId: bigint | null;
  qty: string;
}

export async function saleOutbound(
  tx: Prisma.TransactionClient,
  inventory: InventoryService,
  orderId: bigint,
  lines: SaleOutboundLine[],
  operatorId: bigint,
): Promise<void> {

  const ordered = lines
    .filter((l): l is SaleOutboundLine & { productId: bigint } => l.productId != null)
    .sort((a, b) => (a.productId < b.productId ? -1 : a.productId > b.productId ? 1 : 0));
  for (const l of ordered) {
    await inventory.changeStock(tx, {
      productId: l.productId,
      changeQty: negateQuantity(l.qty),
      bizType: INVENTORY_BIZ_TYPES.SALE_OUT,
      bizId: orderId,
      operatorId,
    });
  }
}

@Injectable()
export class SaleService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryService,
    private readonly opLog: OperationLogService,
    private readonly querySvc: SaleQueryService,
  ) {}

  async create(dto: SalesCreateDto, operator: AuthUser) {
    const orderNo = await nextOrderNo(this.prisma, 'sales_orders');
    return withWriteTx(
      this.prisma,
      saleFkGuard('salesCreate'),
      async (tx) => {
      const customer = dto.customerId != null ? await lockCustomerRow(tx, dto.customerId) : null;
      if (customer) assertCustomerEnabled(customer);
      await lockSaleProducts(tx, dto.items);
      const lines = await buildSaleLines(dto.items, tx);
      const totals = calculateSaleOrderTotals(lines, dto.discountAmount);
      const customerId = dto.customerId != null ? toDbId(dto.customerId) : null;
      const settlement = dto.customerId == null ? SETTLEMENT.CASH : dto.settlement;
      const created = await tx.salesOrder.create({
        data: {
          orderNo,
          status: SALES_ORDER_STATUS.COMPLETED,
          creatorId: operator.id,
          ...saleOrderCommonData({
            customerId,
            settlement,
            totalAmount: totals.totalAmount,
            taxTotal: totals.taxTotal,
            discountAmount: totals.discount,
            saleDate: dto.saleDate,
            remark: dto.remark,
            lines,
          }),
        },
      });
      await saleOutbound(tx, this.inventory, created.id, lines, operator.id);
      await logSaleAction(
        this.opLog,
        operator,
        tx,
        LOG_ACTIONS.SALES_CREATE,
        created.id,
        `销售单 ${created.orderNo}`,
        { totalAmount: totals.totalAmount, discountAmount: totals.discount, lines: lines.length },
      );
      return await this.querySvc.detail(created.id, tx);
    });
  }

  async update(dto: SalesUpdateDto, operator: AuthUser) {
    return withWriteTx(
      this.prisma,
      saleFkGuard('salesUpdate', ORDER_VERSION_CONFLICT),
      async (tx) => {
      const requestedCustomerId = dto.customerId;
      const customer = requestedCustomerId != null ? await lockCustomerRow(tx, requestedCustomerId) : null;
      const locked = await lockEditableSaleOrder(tx, dto.id, dto.expectedVersion, {
        code: ERR.ORDER.NOT_EDITABLE,
        message: '仅已出库的销售单可编辑',
      });
      if (customer) {
        const retained = requestedCustomerId != null && locked.customerId === toDbId(requestedCustomerId);
        assertCustomerEnabled(customer, retained);
      }
      const items = await tx.salesOrderItem.findMany({
        where: { salesOrderId: toDbId(dto.id) },
        orderBy: { productId: 'asc' },
      });
      await lockSaleProducts(tx, items, dto.items);
      const lines = await buildSaleLines(dto.items, tx);
      const effectiveDiscount = dto.discountAmount ?? locked.discountAmount ?? '0';
      const totals = calculateSaleOrderTotals(lines, effectiveDiscount);
      const nextCustomerId =
        dto.customerId === undefined
          ? locked.customerId
          : dto.customerId === null
            ? null
            : toDbId(dto.customerId);
      const nextSettlement: Settlement =
        nextCustomerId == null ? SETTLEMENT.CASH : (dto.settlement ?? locked.settlement);
      await reverseSaleStock(tx, this.inventory, toDbId(dto.id), items, operator.id, '单据修改冲正重出');
      const reversedCount = items.filter((i) => i.productId != null).length;
      await tx.salesOrderItem.deleteMany({ where: { salesOrderId: toDbId(dto.id) } });
      await tx.salesOrder.update({
        where: { id: toDbId(dto.id), version: dto.expectedVersion },
        data: {
          ...saleOrderCommonData({
            customerId: nextCustomerId,
            settlement: nextSettlement,
            totalAmount: totals.totalAmount,
            taxTotal: totals.taxTotal,
            discountAmount: totals.discount,
            saleDate: dto.saleDate,
            remark: dto.remark,
            lines,
          }),
          version: { increment: 1 },
        },
      });
      await saleOutbound(tx, this.inventory, toDbId(dto.id), lines, operator.id);
      await logSaleAction(
        this.opLog,
        operator,
        tx,
        LOG_ACTIONS.SALES_UPDATE,
        toDbId(dto.id),
        `销售单 ${locked.orderNo}`,
        {
          before: {
            status: locked.status,
            lineCount: items.length,
            totalAmount: locked.totalAmount,
            totalQty: sumSaleQty(items),
          },
          after: {
            status: SALES_ORDER_STATUS.COMPLETED,
            lineCount: lines.length,
            totalAmount: totals.totalAmount,
            totalQty: sumSaleQty(lines),
          },
          totalAmount: totals.totalAmount,
          lines: lines.length,
          reversedLines: reversedCount,
        },
      );
      return this.querySvc.detail(toDbId(dto.id), tx);
    });
  }

  async cancel(dto: SalesCancelDto, operator: AuthUser) {
    return withWriteTx(
      this.prisma,
      saleFkGuard('salesCancel', ORDER_VERSION_CONFLICT),
      async (tx) => {
      const locked = await lockEditableSaleOrder(tx, dto.id, undefined, {
        code: ERR.ORDER.NOT_CANCELLABLE,
        message: '该销售单已作废',
      });
      const items = await tx.salesOrderItem.findMany({
        where: { salesOrderId: toDbId(dto.id) },
        orderBy: { productId: 'asc' },
      });
      await lockSaleProducts(tx, items);
      await reverseSaleStock(tx, this.inventory, toDbId(dto.id), items, operator.id, '销售单作废回滚');
      await tx.salesOrder.update({
        where: { id: toDbId(dto.id), version: locked.version },
        data: {
          status: SALES_ORDER_STATUS.CANCELLED,
          cancelReason: dto.cancelReason,
          cancelledBy: operator.id,
          cancelledAt: new Date(),
          version: { increment: 1 },
        },
      });
      await logSaleAction(
        this.opLog,
        operator,
        tx,
        LOG_ACTIONS.SALES_CANCEL,
        toDbId(dto.id),
        `销售单 ${locked.orderNo}`,
        {
          before: { status: locked.status, lineCount: items.length },
          after: { status: SALES_ORDER_STATUS.CANCELLED },
          cancelReason: dto.cancelReason,
          reversedLines: items.filter((i) => i.productId != null).length,
        },
      );
      return { success: true as const };
    });
  }

}
