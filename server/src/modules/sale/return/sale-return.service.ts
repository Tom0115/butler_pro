import { Injectable } from '@nestjs/common';
import {
  ERR,
  INVENTORY_BIZ_TYPES,
  SALE_DOC_STATUS,
  type SaleReturnCancelDto,
  type SaleReturnCreateDto,
  type SaleReturnUpdateDto,
} from '@butler/api-contracts';
import { toWireId, toDbId } from '../../../common/utils/wire-id.js';
import { PrismaService } from '../../../common/prisma/prisma.service.js';
import { OperationLogService } from '../../../common/logger/operation-log.service.js';
import { SaleReturnQueryService } from './sale-return-query.service.js';
import { parseDate } from '../../../common/utils/date.js';
import { casExpect, casWrite } from '../../../common/crud/cas.js';
import { withWriteTx } from '../../../common/db/write-tx.js';
import {
  assertSaleDocActive,
  SALE_RETURN_CAS,
  saleReturnWriteGuard,
} from '../sale-guard.js';
import { resolveSaleDocHead } from '../sale-head.js';
import { nextOrderNo } from '../sale-order-no.js';
import {
  finalizeSaleLines,
  planSaleLines,
  toSaleItemWriteData,
} from '../sale-line.js';
import {
  extractSaleItemProductIds,
  loadSaleReturnItems,
  lockAndLoadSaleProducts,
  lockSaleCustomerIfNeeded,
  lockSaleProducts,
  lockSaleReturnOrderForWrite,
} from '../sale-lock.js';
import { calculateSaleReturnAmount, mergeQtyByProduct, sumQty } from '../sale-totals.js';
import {
  saleReturnCancelLogEntry,
  saleReturnCreateLogEntry,
  saleReturnUpdateLogEntry,
} from '../sale-audit.js';
import { moveSaleStock } from '../sale-stock.js';
import type { AuthUser } from '../../../common/security/auth-context.js';

@Injectable()
export class SaleReturnService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly opLog: OperationLogService,
    private readonly querySvc: SaleReturnQueryService,
  ) {}

  async create(dto: SaleReturnCreateDto, operator: AuthUser) {
    const linePlan = planSaleLines(dto.items);
    const head = resolveSaleDocHead(dto);
    const returnNo = await nextOrderNo(this.prisma, 'sale_return_orders');
    return withWriteTx(
      this.prisma,
      saleReturnWriteGuard('saleReturnCreate'),
      async (tx) => {
        await lockSaleCustomerIfNeeded(tx, head);
        const snapshots = await lockAndLoadSaleProducts(tx, {
          lockIds: linePlan.standardProductIds,
        });
        const lines = finalizeSaleLines(linePlan, snapshots);
        const requested = mergeQtyByProduct(lines);
        const returnAmount = calculateSaleReturnAmount(lines);
        const created = await tx.saleReturnOrder.create({
          data: {
            returnNo,
            salesOrderId: dto.salesOrderId != null ? toDbId(dto.salesOrderId) : null,
            status: SALE_DOC_STATUS.COMPLETED,
            operatorId: operator.id,
            customerId: head.customerId,
            settlement: head.settlement,
            returnAmount,
            returnDate: parseDate(dto.returnDate),
            remark: head.remark,
            items: { create: lines.map(toSaleItemWriteData) },
          },
          select: { id: true },
        });
        await moveSaleStock(
          tx,
          created.id,
          INVENTORY_BIZ_TYPES.SALE_RETURN,
          [...requested].map(([productId, qty]) => ({ productId, qty })),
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
        return { returnNo, id: toWireId(created.id), settlement: head.settlement };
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
        const head = resolveSaleDocHead(dto, order);
        await lockSaleCustomerIfNeeded(tx, head);
        const oldItems = await loadSaleReturnItems(tx, order.id);
        const snapshots = await lockAndLoadSaleProducts(tx, {
          lockIds: [...extractSaleItemProductIds(oldItems), ...linePlan.standardProductIds],
          snapshotIds: linePlan.standardProductIds,
        });
        const lines = finalizeSaleLines(linePlan, snapshots);
        const requested = mergeQtyByProduct(lines);
        const returnAmount = calculateSaleReturnAmount(lines);
        await moveSaleStock(
          tx,
          order.id,
          INVENTORY_BIZ_TYPES.REVERSE_RETURN,
          oldItems,
          operator.id,
          '退货单修改冲正重出',
        );
        await tx.saleReturnItem.deleteMany({ where: { returnOrderId: order.id } });
        await casWrite({
          domain: SALE_RETURN_CAS,
          expectedVersion: dto.expectedVersion,
          execute: () =>
            tx.saleReturnOrder.updateManyAndReturn({
              where: { id: order.id, version: dto.expectedVersion },
              data: {
                customerId: head.customerId,
                settlement: head.settlement,
                returnAmount,
                returnDate: parseDate(dto.returnDate),
                remark: head.remark,
                version: { increment: 1 },
              },
            }),
          reloadVersion: () =>
            tx.saleReturnOrder.findUnique({ where: { id: order.id }, select: { version: true } }),
        });
        await tx.saleReturnItem.createMany({
          data: lines.map((line) => ({ returnOrderId: order.id, ...toSaleItemWriteData(line) })),
        });
        await moveSaleStock(
          tx,
          order.id,
          INVENTORY_BIZ_TYPES.SALE_RETURN,
          [...requested].map(([productId, qty]) => ({ productId, qty })),
          operator.id,
        );
        await this.opLog.log(
          saleReturnUpdateLogEntry(operator, order.id, order.returnNo, {
            before: {
              status: order.status,
              lineCount: oldItems.length,
              returnAmount: order.returnAmount,
              totalQty: sumQty(oldItems),
            },
            after: {
              status: SALE_DOC_STATUS.COMPLETED,
              lineCount: lines.length,
              returnAmount,
              totalQty: sumQty(lines),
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
