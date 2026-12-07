import { Injectable } from '@nestjs/common';
import {
  ERR,
  INVENTORY_BIZ_TYPES,
  SALE_DOC_STATUS,
  SETTLEMENT,
  type ErrorCode,
  type Settlement,
  type SalesCancelDto,
  type SalesCreateDto,
  type SalesUpdateDto,
} from '@butler/api-contracts';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { PrismaService } from '../../../common/prisma/prisma.service.js';

import { withWriteTx } from '../../../common/db/write-tx.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { parseDate } from '../../../common/utils/date.js';
import { toDbId } from '../../../common/utils/wire-id.js';
import {
  assertSaleProductsEnabled,
  isCompletedSalesOrder,
  SALE_ORDER_NOT_FOUND,
  SALE_ORDER_VERSION_CONFLICT,
  saleFkGuard,
  standardProductDbIds,
} from '../sale-guard.js';
import { nextOrderNo } from '../sale-order-no.js';
import { buildSaleLines, toSaleItemCreateData, type PricedSaleLine } from '../sale-line.js';
import { assertDocEditable, lockSaleProducts } from '../sale-lock.js';
import { calculateSaleOrderTotals, sumQty } from '../sale-totals.js';
import { saleCancelLogEntry, saleCreateLogEntry, saleUpdateLogEntry } from '../sale-audit.js';
import { moveSaleStock } from '../sale-stock.js';
import { OperationLogService } from '../../../common/logger/operation-log.service.js';
import { SaleQueryService } from './sale-query.service.js';
import { type AuthUser } from '../../../common/security/auth-context.js';
import { assertCustomerEnabled, lockCustomerRow } from '../../customer/customer-lock.js';

type LockedSaleOrder = {
  status: string;
  orderNo: string;
  customerId: bigint | null;
  settlement: Settlement;
  totalAmount: string;
  discountAmount: string;
  version: number;
};

async function lockEditableSaleOrder(
  tx: Prisma.TransactionClient,
  id: string,
  expectedVersion: number | undefined,
  opts: { code: ErrorCode; message: string; versionConflict: { code: ErrorCode; message: string } },
): Promise<LockedSaleOrder> {
  const rows = await tx.$queryRaw<
    Array<{
      status: string;
      order_no: string;
      customer_id: bigint | null;
      settlement: Settlement;
      total_amount: string;
      discount_amount: string;
      version: number;
    }>
  >`
    SELECT status::text AS status, order_no, customer_id, settlement::text AS settlement,
           total_amount::text AS total_amount, discount_amount::text AS discount_amount,
           version
    FROM sales_orders WHERE id = ${toDbId(id)} FOR UPDATE
  `;
  if (rows.length === 0) throw new BizException(SALE_ORDER_NOT_FOUND.code, SALE_ORDER_NOT_FOUND.message);
  const r = rows[0];
  const locked: LockedSaleOrder = {
    status: r.status,
    orderNo: r.order_no,
    customerId: r.customer_id,
    settlement: r.settlement,
    totalAmount: r.total_amount,
    discountAmount: r.discount_amount,
    version: r.version,
  };
  assertDocEditable(locked, isCompletedSalesOrder, expectedVersion, opts);
  return locked;
}

function saleOrderCommonData(input: {
  customerId: bigint | null;
  settlement: Settlement;
  totalAmount: string;
  taxTotal: string;
  discountAmount: string;
  saleDate: string;
  remark: string | null | undefined;
  lines: PricedSaleLine[];
}) {
  return {
    customerId: input.customerId,
    settlement: input.settlement,
    totalAmount: input.totalAmount,
    taxTotal: input.taxTotal,
    discountAmount: input.discountAmount,
    saleDate: parseDate(input.saleDate),
    remark: input.remark,
    items: { create: input.lines.map(toSaleItemCreateData) },
  };
}

@Injectable()
export class SaleService {
  constructor(
    private readonly prisma: PrismaService,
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
      await assertSaleProductsEnabled(tx, standardProductDbIds(dto.items));
      const lines = await buildSaleLines(dto.items, tx);
      const totals = calculateSaleOrderTotals(lines, dto.discountAmount);
      const customerId = dto.customerId != null ? toDbId(dto.customerId) : null;
      const settlement = dto.customerId == null ? SETTLEMENT.CASH : dto.settlement;
      const created = await tx.salesOrder.create({
        data: {
          orderNo,
          status: SALE_DOC_STATUS.COMPLETED,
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
      await moveSaleStock(tx, created.id, INVENTORY_BIZ_TYPES.SALE_OUT, lines, operator.id);
      await this.opLog.log(
        saleCreateLogEntry(operator, created.id, created.orderNo, {
          totalAmount: totals.totalAmount,
          discountAmount: totals.discount,
          lines: lines.length,
        }),
        { tx },
      );
      return await this.querySvc.detail(created.id, tx);
    });
  }

  async update(dto: SalesUpdateDto, operator: AuthUser) {
    return withWriteTx(
      this.prisma,
      saleFkGuard('salesUpdate', SALE_ORDER_VERSION_CONFLICT),
      async (tx) => {
      const requestedCustomerId = dto.customerId;
      const customer = requestedCustomerId != null ? await lockCustomerRow(tx, requestedCustomerId) : null;
      const locked = await lockEditableSaleOrder(tx, dto.id, dto.expectedVersion, {
        code: ERR.SALE.ORDER_NOT_EDITABLE,
        message: '仅已出库的销售单可编辑',
        versionConflict: SALE_ORDER_VERSION_CONFLICT,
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
      const retainedProductIds = new Set(
        items.flatMap((i) => (i.productId == null ? [] : [i.productId])),
      );
      const newProductIds = standardProductDbIds(dto.items).filter(
        (id) => !retainedProductIds.has(id),
      );
      await assertSaleProductsEnabled(tx, newProductIds);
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
      await moveSaleStock(tx, toDbId(dto.id), INVENTORY_BIZ_TYPES.REVERSE_SALE, items, operator.id, '单据修改冲正重出');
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
      await moveSaleStock(tx, toDbId(dto.id), INVENTORY_BIZ_TYPES.SALE_OUT, lines, operator.id);
      await this.opLog.log(
        saleUpdateLogEntry(operator, toDbId(dto.id), locked.orderNo, {
          before: {
            status: locked.status,
            lineCount: items.length,
            totalAmount: locked.totalAmount,
            totalQty: sumQty(items),
          },
          after: {
            status: SALE_DOC_STATUS.COMPLETED,
            lineCount: lines.length,
            totalAmount: totals.totalAmount,
            totalQty: sumQty(lines),
          },
          totalAmount: totals.totalAmount,
          lines: lines.length,
          reversedLines: reversedCount,
        }),
        { tx },
      );
      return this.querySvc.detail(toDbId(dto.id), tx);
    });
  }

  async cancel(dto: SalesCancelDto, operator: AuthUser) {
    return withWriteTx(
      this.prisma,
      saleFkGuard('salesCancel', SALE_ORDER_VERSION_CONFLICT),
      async (tx) => {
      const locked = await lockEditableSaleOrder(tx, dto.id, undefined, {
        code: ERR.SALE.ORDER_NOT_CANCELLABLE,
        message: '该销售单已作废',
        versionConflict: SALE_ORDER_VERSION_CONFLICT,
      });
      const items = await tx.salesOrderItem.findMany({
        where: { salesOrderId: toDbId(dto.id) },
        orderBy: { productId: 'asc' },
      });
      await lockSaleProducts(tx, items);
      await moveSaleStock(tx, toDbId(dto.id), INVENTORY_BIZ_TYPES.REVERSE_SALE, items, operator.id, '销售单作废回滚');
      await tx.salesOrder.update({
        where: { id: toDbId(dto.id), version: locked.version },
        data: {
          status: SALE_DOC_STATUS.CANCELLED,
          cancelReason: dto.cancelReason,
          cancelledBy: operator.id,
          cancelledAt: new Date(),
          version: { increment: 1 },
        },
      });
      await this.opLog.log(
        saleCancelLogEntry(operator, toDbId(dto.id), locked.orderNo, {
          before: { status: locked.status, lineCount: items.length },
          cancelReason: dto.cancelReason,
          reversedLines: items.filter((i) => i.productId != null).length,
        }),
        { tx },
      );
      return { success: true as const };
    });
  }

}
