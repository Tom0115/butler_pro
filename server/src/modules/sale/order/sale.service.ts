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
import { Prisma } from '../../../generated/prisma-client/client.js';
import { PrismaService } from '../../../common/prisma/prisma.service.js';

import { withWriteTx } from '../../../common/db/write-tx.js';
import { casExpect, casWrite } from '../../../common/crud/cas.js';
import { parseDate } from '../../../common/utils/date.js';
import { toDbId } from '../../../common/utils/wire-id.js';
import {
  assertNewProductsSellable,
  assertSaleProductsEnabled,
  isCompletedSalesOrder,
  SALE_ORDER_CAS,
  saleFkGuard,
  standardProductDbIds,
} from '../sale-guard.js';
import { nextOrderNo } from '../sale-order-no.js';
import { buildSaleLines, toSaleItemCreateData, type PricedSaleLine } from '../sale-line.js';
import {
  assertDocStatus,
  loadSaleItems,
  lockSaleOrderForWrite,
  lockSaleProducts,
} from '../sale-lock.js';
import {
  assertHeadCustomerUsable,
  mergeSaleHead,
  saleHeadChangedFields,
  type MergedSaleHead,
} from '../sale-head.js';
import { calculateSaleOrderTotals, sumQty } from '../sale-totals.js';
import { saleCancelLogEntry, saleCreateLogEntry, saleUpdateLogEntry } from '../sale-audit.js';
import { moveSaleStock } from '../sale-stock.js';
import { OperationLogService } from '../../../common/logger/operation-log.service.js';
import { SaleQueryService } from './sale-query.service.js';
import { type AuthUser } from '../../../common/security/auth-context.js';
import { assertCustomerEnabled, lockCustomerRow } from '../../customer/customer-lock.js';

type SaleOrderTotals = ReturnType<typeof calculateSaleOrderTotals>;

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

async function rewriteSaleOrderContent(
  tx: Prisma.TransactionClient,
  input: {
    orderId: bigint;
    expectedVersion: number;
    head: MergedSaleHead;
    totals: SaleOrderTotals;
    lines: PricedSaleLine[];
    oldItems: ReadonlyArray<{ productId: bigint | null; qty: string | Prisma.Decimal }>;
    operatorId: bigint;
  },
): Promise<void> {
  await moveSaleStock(
    tx,
    input.orderId,
    INVENTORY_BIZ_TYPES.REVERSE_SALE,
    input.oldItems,
    input.operatorId,
    '单据修改冲正重出',
  );
  await tx.salesOrderItem.deleteMany({ where: { salesOrderId: input.orderId } });
  await casWrite({
    domain: SALE_ORDER_CAS,
    expectedVersion: input.expectedVersion,
    execute: () =>
      tx.salesOrder.updateManyAndReturn({
        where: { id: input.orderId, version: input.expectedVersion },
        data: {
          ...saleOrderHeadData({
            customerId: input.head.customerId,
            settlement: input.head.settlement,
            totalAmount: input.totals.totalAmount,
            taxTotal: input.totals.taxTotal,
            discountAmount: input.totals.discount,
            saleDate: input.head.saleDate,
            remark: input.head.remark,
          }),
          version: { increment: 1 },
        },
      }),
    reloadVersion: () =>
      tx.salesOrder.findUnique({ where: { id: input.orderId }, select: { version: true } }),
  });
  await tx.salesOrderItem.createMany({
    data: input.lines.map((line) => ({ salesOrderId: input.orderId, ...toSaleItemCreateData(line) })),
  });
  await moveSaleStock(tx, input.orderId, INVENTORY_BIZ_TYPES.SALE_OUT, input.lines, input.operatorId);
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
      const doc = await lockSaleOrderForWrite(tx, dto.id);
      assertDocStatus(doc.status, isCompletedSalesOrder, {
        code: ERR.SALE.ORDER_NOT_EDITABLE,
        message: '仅已出库的销售单可编辑',
      });
      casExpect(doc, SALE_ORDER_CAS, dto.expectedVersion);
      const oldItems = await loadSaleItems(tx, doc.id);
      await lockSaleProducts(tx, oldItems, dto.items);
      const head = mergeSaleHead(dto, doc);
      await assertHeadCustomerUsable(tx, head.customer);
      await assertNewProductsSellable(tx, oldItems, dto.items);
      const lines = await buildSaleLines(dto.items, tx);
      const totals = calculateSaleOrderTotals(lines, head.discountAmount);
      await rewriteSaleOrderContent(tx, {
        orderId: doc.id,
        expectedVersion: dto.expectedVersion,
        head,
        totals,
        lines,
        oldItems,
        operatorId: operator.id,
      });
      await this.opLog.log(
        saleUpdateLogEntry(operator, doc.id, doc.orderNo, {
          changed: saleHeadChangedFields(head, doc),
          before: {
            status: doc.status,
            lineCount: oldItems.length,
            totalAmount: doc.totalAmount,
            totalQty: sumQty(oldItems),
          },
          after: {
            status: SALE_DOC_STATUS.COMPLETED,
            lineCount: lines.length,
            totalAmount: totals.totalAmount,
            totalQty: sumQty(lines),
          },
          totalAmount: totals.totalAmount,
          lines: lines.length,
          reversedLines: oldItems.filter((i) => i.productId != null).length,
        }),
        { tx },
      );
      return this.querySvc.detail(doc.id, tx);
    });
  }

  async cancel(dto: SalesCancelDto, operator: AuthUser) {
    return withWriteTx(
      this.prisma,
      saleFkGuard('salesCancel'),
      async (tx) => {
      const doc = await lockSaleOrderForWrite(tx, dto.id);
      assertDocStatus(doc.status, isCompletedSalesOrder, {
        code: ERR.SALE.ORDER_NOT_CANCELLABLE,
        message: '该销售单已作废',
      });
      const items = await loadSaleItems(tx, doc.id);
      await lockSaleProducts(tx, items);
      await moveSaleStock(tx, doc.id, INVENTORY_BIZ_TYPES.REVERSE_SALE, items, operator.id, '销售单作废回滚');
      await casWrite({
        domain: SALE_ORDER_CAS,
        expectedVersion: doc.version,
        execute: () =>
          tx.salesOrder.updateManyAndReturn({
            where: { id: doc.id, version: doc.version },
            data: {
              status: SALE_DOC_STATUS.CANCELLED,
              cancelReason: dto.cancelReason,
              cancelledBy: operator.id,
              cancelledAt: new Date(),
              version: { increment: 1 },
            },
          }),
        reloadVersion: () =>
          tx.salesOrder.findUnique({ where: { id: doc.id }, select: { version: true } }),
      });
      await this.opLog.log(
        saleCancelLogEntry(operator, doc.id, doc.orderNo, {
          before: { status: doc.status, lineCount: items.length },
          cancelReason: dto.cancelReason,
          reversedLines: items.filter((i) => i.productId != null).length,
        }),
        { tx },
      );
      return { success: true as const };
    });
  }

}
