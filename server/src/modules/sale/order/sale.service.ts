import { Injectable } from '@nestjs/common';
import {
  ERR,
  INVENTORY_BIZ_TYPES,
  SALE_DOC_STATUS,
  type SalesCancelDto,
  type SalesCreateDto,
  type SalesUpdateDto,
} from '@butler/api-contracts';
import type { Prisma } from '../../../generated/prisma-client/client.js';
import { PrismaService } from '../../../common/prisma/prisma.service.js';
import { withWriteTx } from '../../../common/db/write-tx.js';
import { casExpect, casWrite } from '../../../common/crud/cas.js';
import { toDbId } from '../../../common/utils/wire-id.js';
import {
  assertProductsSellable,
  assertSaleDocActive,
  diffAddedProductIds,
  SALE_ORDER_CAS,
  saleOrderWriteGuard,
} from '../sale-guard.js';
import { nextSaleOrderNo } from '../sale-order-no.js';
import {
  finalizeSaleLines,
  planSaleLines,
  toSaleItemWriteData,
  type FinalizedSaleLine,
} from '../sale-line.js';
import {
  extractSaleItemProductIds,
  loadSaleItems,
  lockAndLoadSaleProducts,
  lockSaleCustomerIfNeeded,
  lockSaleOrderForWrite,
  lockSaleProducts,
  type LockedSaleItem,
} from '../sale-lock.js';
import {
  finalizeSaleOrderHead,
  planSaleOrderHead,
  type SaleOrderHeadWriteData,
} from '../sale-head.js';
import { calculateSaleOrderTotals, sumSaleQty } from '../sale-totals.js';
import { saleCancelLogEntry, saleCreateLogEntry, saleUpdateLogEntry } from '../sale-audit.js';
import { moveSaleStock } from '../sale-stock.js';
import { OperationLogService } from '../../../common/logger/operation-log.service.js';
import { SaleQueryService } from './sale-query.service.js';
import { type AuthUser } from '../../../common/security/auth-context.js';

async function rewriteSaleOrderContent(
  tx: Prisma.TransactionClient,
  input: {
    orderId: bigint;
    expectedVersion: number;
    headData: SaleOrderHeadWriteData;
    lines: FinalizedSaleLine[];
    oldItems: readonly LockedSaleItem[];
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
          ...input.headData,
          version: { increment: 1 },
        },
      }),
    reloadVersion: () =>
      tx.salesOrder.findUnique({ where: { id: input.orderId }, select: { version: true } }),
  });
  await tx.salesOrderItem.createMany({
    data: input.lines.map((line) => ({ salesOrderId: input.orderId, ...toSaleItemWriteData(line) })),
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
    const linePlan = planSaleLines(dto.items);
    const headPlan = planSaleOrderHead(dto);
    const orderNo = await nextSaleOrderNo(this.prisma, 'order');
    return withWriteTx(
      this.prisma,
      saleOrderWriteGuard('salesCreate'),
      async (tx) => {
        await lockSaleCustomerIfNeeded(tx, headPlan);
        const snapshots = await lockAndLoadSaleProducts(tx, {
          lockIds: linePlan.standardProductIds,
        });
        const lines = finalizeSaleLines(linePlan, snapshots);
        assertProductsSellable(linePlan.standardProductIds, snapshots);
        const totals = calculateSaleOrderTotals(lines, headPlan.requestedDiscount);
        const { writeData } = finalizeSaleOrderHead(headPlan, totals);
        const created = await tx.salesOrder.create({
          data: {
            orderNo,
            status: SALE_DOC_STATUS.COMPLETED,
            creatorId: operator.id,
            ...writeData,
            items: { create: lines.map(toSaleItemWriteData) },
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
      },
    );
  }

  async update(dto: SalesUpdateDto, operator: AuthUser) {
    const orderId = toDbId(dto.id);
    const linePlan = planSaleLines(dto.items);
    return withWriteTx(
      this.prisma,
      saleOrderWriteGuard('salesUpdate'),
      async (tx) => {
        const doc = await lockSaleOrderForWrite(tx, orderId);
        assertSaleDocActive(doc.status, {
          code: ERR.SALE.ORDER_NOT_EDITABLE,
          message: '仅已出库的销售单可编辑',
        });
        casExpect(doc, SALE_ORDER_CAS, dto.expectedVersion);
        const headPlan = planSaleOrderHead(dto, doc);
        await lockSaleCustomerIfNeeded(tx, headPlan);
        const oldItems = await loadSaleItems(tx, doc.id);
        const snapshots = await lockAndLoadSaleProducts(tx, {
          lockIds: [...extractSaleItemProductIds(oldItems), ...linePlan.standardProductIds],
          snapshotIds: linePlan.standardProductIds,
        });
        const lines = finalizeSaleLines(linePlan, snapshots);
        assertProductsSellable(diffAddedProductIds(oldItems, linePlan.standardProductIds), snapshots);
        const totals = calculateSaleOrderTotals(lines, headPlan.requestedDiscount);
        const { writeData, changed } = finalizeSaleOrderHead(headPlan, totals, doc);
        await rewriteSaleOrderContent(tx, {
          orderId: doc.id,
          expectedVersion: dto.expectedVersion,
          headData: writeData,
          lines,
          oldItems,
          operatorId: operator.id,
        });
        await this.opLog.log(
          saleUpdateLogEntry(operator, doc.id, doc.orderNo, {
            changed,
            before: {
              status: doc.status,
              lineCount: oldItems.length,
              totalAmount: doc.totalAmount,
              totalQty: sumSaleQty(oldItems),
            },
            after: {
              status: SALE_DOC_STATUS.COMPLETED,
              lineCount: lines.length,
              totalAmount: totals.totalAmount,
              totalQty: sumSaleQty(lines),
            },
            totalAmount: totals.totalAmount,
            lines: lines.length,
            reversedLines: oldItems.filter((i) => i.productId != null).length,
          }),
          { tx },
        );
        return this.querySvc.detail(doc.id, tx);
      },
    );
  }

  async cancel(dto: SalesCancelDto, operator: AuthUser) {
    const orderId = toDbId(dto.id);
    return withWriteTx(
      this.prisma,
      saleOrderWriteGuard('salesCancel'),
      async (tx) => {
        const doc = await lockSaleOrderForWrite(tx, orderId);
        assertSaleDocActive(doc.status, {
          code: ERR.SALE.ORDER_NOT_CANCELLABLE,
          message: '该销售单已作废',
        });
        const items = await loadSaleItems(tx, doc.id);
        await lockSaleProducts(tx, extractSaleItemProductIds(items));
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
      },
    );
  }
}
