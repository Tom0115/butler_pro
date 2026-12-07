import { Injectable } from '@nestjs/common';
import {
  ERR,
  INVENTORY_BIZ_TYPES,
  SALE_DOC_STATUS,
  SETTLEMENT,
  type Settlement,
  type SalesCancelDto,
  type SalesCreateDto,
  type SalesUpdateDto,
} from '@butler/api-contracts';
import { PrismaService } from '../../../common/prisma/prisma.service.js';

import { withWriteTx } from '../../../common/db/write-tx.js';
import { casExpect, casWrite } from '../../../common/crud/cas.js';
import { parseDate } from '../../../common/utils/date.js';
import { toDbId } from '../../../common/utils/wire-id.js';
import {
  assertSaleProductsEnabled,
  isCompletedSalesOrder,
  SALE_ORDER_CAS,
  saleFkGuard,
  standardProductDbIds,
} from '../sale-guard.js';
import { nextOrderNo } from '../sale-order-no.js';
import { buildSaleLines, toSaleItemCreateData } from '../sale-line.js';
import { assertDocStatus, lockSaleOrderForWrite, lockSaleProducts } from '../sale-lock.js';
import { calculateSaleOrderTotals, sumQty } from '../sale-totals.js';
import { saleCancelLogEntry, saleCreateLogEntry, saleUpdateLogEntry } from '../sale-audit.js';
import { moveSaleStock } from '../sale-stock.js';
import { OperationLogService } from '../../../common/logger/operation-log.service.js';
import { SaleQueryService } from './sale-query.service.js';
import { type AuthUser } from '../../../common/security/auth-context.js';
import { assertCustomerEnabled, lockCustomerRow } from '../../customer/customer-lock.js';

function saleOrderHeadData(input: {
  customerId: bigint | null;
  settlement: Settlement;
  totalAmount: string;
  taxTotal: string;
  discountAmount: string;
  saleDate: string;
  remark: string | null | undefined;
}) {
  return {
    customerId: input.customerId,
    settlement: input.settlement,
    totalAmount: input.totalAmount,
    taxTotal: input.taxTotal,
    discountAmount: input.discountAmount,
    saleDate: parseDate(input.saleDate),
    remark: input.remark,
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
          ...saleOrderHeadData({
            customerId,
            settlement,
            totalAmount: totals.totalAmount,
            taxTotal: totals.taxTotal,
            discountAmount: totals.discount,
            saleDate: dto.saleDate,
            remark: dto.remark,
          }),
          items: { create: lines.map(toSaleItemCreateData) },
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
      saleFkGuard('salesUpdate'),
      async (tx) => {
      const requestedCustomerId = dto.customerId;
      const customer = requestedCustomerId != null ? await lockCustomerRow(tx, requestedCustomerId) : null;
      const locked = await lockSaleOrderForWrite(tx, dto.id);
      assertDocStatus(locked.status, isCompletedSalesOrder, {
        code: ERR.SALE.ORDER_NOT_EDITABLE,
        message: '仅已出库的销售单可编辑',
      });
      casExpect(locked, SALE_ORDER_CAS, dto.expectedVersion);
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
      const effectiveDiscount = dto.discountAmount ?? locked.discountAmount;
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
      await casWrite({
        domain: SALE_ORDER_CAS,
        expectedVersion: dto.expectedVersion,
        execute: () =>
          tx.salesOrder.updateManyAndReturn({
            where: { id: toDbId(dto.id), version: dto.expectedVersion },
            data: {
              ...saleOrderHeadData({
                customerId: nextCustomerId,
                settlement: nextSettlement,
                totalAmount: totals.totalAmount,
                taxTotal: totals.taxTotal,
                discountAmount: totals.discount,
                saleDate: dto.saleDate,
                remark: dto.remark,
              }),
              version: { increment: 1 },
            },
          }),
        reloadVersion: () =>
          tx.salesOrder.findUnique({ where: { id: toDbId(dto.id) }, select: { version: true } }),
      });
      await tx.salesOrderItem.createMany({
        data: lines.map((line) => ({ salesOrderId: toDbId(dto.id), ...toSaleItemCreateData(line) })),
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
      saleFkGuard('salesCancel'),
      async (tx) => {
      const locked = await lockSaleOrderForWrite(tx, dto.id);
      assertDocStatus(locked.status, isCompletedSalesOrder, {
        code: ERR.SALE.ORDER_NOT_CANCELLABLE,
        message: '该销售单已作废',
      });
      const items = await tx.salesOrderItem.findMany({
        where: { salesOrderId: toDbId(dto.id) },
        orderBy: { productId: 'asc' },
      });
      await lockSaleProducts(tx, items);
      await moveSaleStock(tx, toDbId(dto.id), INVENTORY_BIZ_TYPES.REVERSE_SALE, items, operator.id, '销售单作废回滚');
      await casWrite({
        domain: SALE_ORDER_CAS,
        expectedVersion: locked.version,
        execute: () =>
          tx.salesOrder.updateManyAndReturn({
            where: { id: toDbId(dto.id), version: locked.version },
            data: {
              status: SALE_DOC_STATUS.CANCELLED,
              cancelReason: dto.cancelReason,
              cancelledBy: operator.id,
              cancelledAt: new Date(),
              version: { increment: 1 },
            },
          }),
        reloadVersion: () =>
          tx.salesOrder.findUnique({ where: { id: toDbId(dto.id) }, select: { version: true } }),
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
