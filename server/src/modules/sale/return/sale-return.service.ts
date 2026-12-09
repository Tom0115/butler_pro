import { Injectable } from '@nestjs/common';
import {
  ERR,
  INVENTORY_BIZ_TYPES,
  SALE_DOC_STATUS,
  type SaleReturnCancelDto,
  type SaleReturnCreateDto,
  type SaleReturnUpdateDto,
} from '@butler/api-contracts';
import type { Prisma } from '../../../generated/prisma-client/client.js';
import { toDbId } from '../../../common/utils/wire-id.js';
import { PrismaService } from '../../../common/prisma/prisma.service.js';
import { OperationLogService } from '../../../common/logger/operation-log.service.js';
import { SaleReturnQueryService } from './sale-return-query.service.js';
import { casExpect, casWrite } from '../../../common/crud/cas.js';
import { withWriteTx } from '../../../common/db/write-tx.js';
import {
  assertSaleDocActive,
  SALE_RETURN_CAS,
  saleReturnWriteGuard,
} from '../sale-guard.js';
import {
  finalizeSaleReturnHead,
  planSaleReturnHead,
  type SaleReturnHeadWriteData,
} from '../sale-head.js';
import { nextSaleOrderNo } from '../sale-order-no.js';
import {
  finalizeSaleLines,
  planSaleLines,
  toSaleItemWriteData,
  type FinalizedSaleLine,
} from '../sale-line.js';
import {
  extractSaleItemProductIds,
  loadSaleReturnItems,
  lockAndLoadSaleProducts,
  lockSaleCustomerIfNeeded,
  lockSaleProducts,
  lockSaleReturnOrderForWrite,
  type LockedSaleItem,
} from '../sale-lock.js';
import { calculateSaleReturnAmount, sumSaleQty } from '../sale-totals.js';
import {
  saleReturnCancelLogEntry,
  saleReturnCreateLogEntry,
  saleReturnUpdateLogEntry,
} from '../sale-audit.js';
import { moveSaleStock } from '../sale-stock.js';
import type { AuthUser } from '../../../common/security/auth-context.js';

async function rewriteSaleReturnOrderContent(
  tx: Prisma.TransactionClient,
  input: {
    returnOrderId: bigint;
    expectedVersion: number;
    headData: SaleReturnHeadWriteData;
    lines: FinalizedSaleLine[];
    oldItems: readonly LockedSaleItem[];
    operatorId: bigint;
  },
): Promise<void> {
  await moveSaleStock(
    tx,
    input.returnOrderId,
    INVENTORY_BIZ_TYPES.REVERSE_RETURN,
    input.oldItems,
    input.operatorId,
    '退货单修改冲正重出',
  );
  await tx.saleReturnItem.deleteMany({ where: { returnOrderId: input.returnOrderId } });
  await casWrite({
    domain: SALE_RETURN_CAS,
    expectedVersion: input.expectedVersion,
    execute: () =>
      tx.saleReturnOrder.updateManyAndReturn({
        where: { id: input.returnOrderId, version: input.expectedVersion },
        data: {
          ...input.headData,
          version: { increment: 1 },
        },
      }),
    reloadVersion: () =>
      tx.saleReturnOrder.findUnique({ where: { id: input.returnOrderId }, select: { version: true } }),
  });
  await tx.saleReturnItem.createMany({
    data: input.lines.map((line) => ({ returnOrderId: input.returnOrderId, ...toSaleItemWriteData(line) })),
  });
  await moveSaleStock(tx, input.returnOrderId, INVENTORY_BIZ_TYPES.SALE_RETURN, input.lines, input.operatorId);
}

@Injectable()
export class SaleReturnService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly opLog: OperationLogService,
    private readonly querySvc: SaleReturnQueryService,
  ) {}

  async create(dto: SaleReturnCreateDto, operator: AuthUser) {
    const linePlan = planSaleLines(dto.items);
    const head = planSaleReturnHead(dto);
    const returnNo = await nextSaleOrderNo(this.prisma, 'return');
    return withWriteTx(
      this.prisma,
      saleReturnWriteGuard('saleReturnCreate'),
      async (tx) => {
        await lockSaleCustomerIfNeeded(tx, head);
        const snapshots = await lockAndLoadSaleProducts(tx, {
          lockIds: linePlan.standardProductIds,
        });
        const lines = finalizeSaleLines(linePlan, snapshots);
        const returnAmount = calculateSaleReturnAmount(lines);
        const { writeData } = finalizeSaleReturnHead(head, returnAmount);
        const created = await tx.saleReturnOrder.create({
          data: {
            returnNo,
            salesOrderId: dto.salesOrderId != null ? toDbId(dto.salesOrderId) : null,
            status: SALE_DOC_STATUS.COMPLETED,
            operatorId: operator.id,
            ...writeData,
            items: { create: lines.map(toSaleItemWriteData) },
          },
          select: { id: true },
        });
        await moveSaleStock(
          tx,
          created.id,
          INVENTORY_BIZ_TYPES.SALE_RETURN,
          lines,
          operator.id,
        );
        await this.opLog.log(
          saleReturnCreateLogEntry(operator, created.id, returnNo, {
            returnAmount,
            returnDate: dto.returnDate,
            salesOrderId: dto.salesOrderId,
            settlement: head.settlement,
            lines: lines.length,
            confirmOverReturn: dto.confirmOverReturn,
          }),
          { tx },
        );
        return this.querySvc.detail(created.id, tx);
      },
    );
  }

  async update(dto: SaleReturnUpdateDto, operator: AuthUser) {
    const returnOrderId = toDbId(dto.id);
    const linePlan = planSaleLines(dto.items);
    return withWriteTx(
      this.prisma,
      saleReturnWriteGuard('saleReturnUpdate'),
      async (tx) => {
        const order = await lockSaleReturnOrderForWrite(tx, returnOrderId);
        assertSaleDocActive(order.status, {
          code: ERR.SALE.RETURN_NOT_EDITABLE,
          message: '仅已确认的退货单可编辑',
        });
        casExpect(order, SALE_RETURN_CAS, dto.expectedVersion);
        const head = planSaleReturnHead(dto, order);
        await lockSaleCustomerIfNeeded(tx, head);
        const oldItems = await loadSaleReturnItems(tx, order.id);
        const snapshots = await lockAndLoadSaleProducts(tx, {
          lockIds: [...extractSaleItemProductIds(oldItems), ...linePlan.standardProductIds],
          snapshotIds: linePlan.standardProductIds,
        });
        const lines = finalizeSaleLines(linePlan, snapshots);
        const returnAmount = calculateSaleReturnAmount(lines);
        const { writeData, changed } = finalizeSaleReturnHead(head, returnAmount, order);
        await rewriteSaleReturnOrderContent(tx, {
          returnOrderId: order.id,
          expectedVersion: dto.expectedVersion,
          headData: writeData,
          lines,
          oldItems,
          operatorId: operator.id,
        });
        await this.opLog.log(
          saleReturnUpdateLogEntry(operator, order.id, order.returnNo, {
            changed,
            before: {
              status: order.status,
              lineCount: oldItems.length,
              returnAmount: order.returnAmount,
              totalQty: sumSaleQty(oldItems),
            },
            after: {
              status: SALE_DOC_STATUS.COMPLETED,
              lineCount: lines.length,
              returnAmount,
              totalQty: sumSaleQty(lines),
            },
            returnDate: dto.returnDate,
            lines: lines.length,
            reversedLines: oldItems.filter((i) => i.productId != null).length,
            confirmOverReturn: dto.confirmOverReturn,
          }),
          { tx },
        );
        return this.querySvc.detail(order.id, tx);
      },
    );
  }

  async cancel(dto: SaleReturnCancelDto, operator: AuthUser) {
    const returnOrderId = toDbId(dto.id);
    return withWriteTx(
      this.prisma,
      saleReturnWriteGuard('saleReturnCancel'),
      async (tx) => {
        const order = await lockSaleReturnOrderForWrite(tx, returnOrderId);
        assertSaleDocActive(order.status, {
          code: ERR.SALE.RETURN_NOT_CANCELLABLE,
          message: '该退货单已作废',
        });
        const items = await loadSaleReturnItems(tx, order.id);
        await lockSaleProducts(tx, extractSaleItemProductIds(items));
        await moveSaleStock(
          tx,
          order.id,
          INVENTORY_BIZ_TYPES.REVERSE_RETURN,
          items,
          operator.id,
          '作废退货回滚',
        );
        await casWrite({
          domain: SALE_RETURN_CAS,
          expectedVersion: order.version,
          execute: () =>
            tx.saleReturnOrder.updateManyAndReturn({
              where: { id: order.id, version: order.version },
              data: {
                status: SALE_DOC_STATUS.CANCELLED,
                cancelReason: dto.cancelReason,
                cancelledBy: operator.id,
                cancelledAt: new Date(),
                version: { increment: 1 },
              },
            }),
          reloadVersion: () =>
            tx.saleReturnOrder.findUnique({ where: { id: order.id }, select: { version: true } }),
        });
        await this.opLog.log(
          saleReturnCancelLogEntry(operator, order.id, order.returnNo, {
            before: { status: order.status, lineCount: items.length },
            cancelReason: dto.cancelReason,
            reversedLines: items.filter((item) => item.productId != null).length,
          }),
          { tx },
        );
        return { success: true as const };
      },
    );
  }
}
