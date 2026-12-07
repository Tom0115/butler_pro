import { Injectable } from '@nestjs/common';
import {
  ERR,
  INVENTORY_BIZ_TYPES,
  SALE_DOC_STATUS,
  SETTLEMENT,
  type ErrorCode,
  type SaleDocStatus,
  type Settlement,
} from '@butler/api-contracts';
import type {
  SaleReturnCancelDto,
  SaleReturnCreateDto,
  SaleReturnUpdateDto,
} from '@butler/api-contracts';
import { toWireId, toDbId } from '../../../common/utils/wire-id.js';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { PrismaService } from '../../../common/prisma/prisma.service.js';

import { OperationLogService } from '../../../common/logger/operation-log.service.js';
import { SaleReturnQueryService } from './sale-return-query.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { parseDate } from '../../../common/utils/date.js';
import { SALE_RETURN_NOT_FOUND, SALE_RETURN_VERSION_CONFLICT, saleFkGuard } from '../sale-guard.js';
import { nextOrderNo } from '../sale-order-no.js';
import { buildSaleLines, toSaleItemCreateData, type PricedSaleLine } from '../sale-line.js';
import { assertDocEditable, lockSaleProducts } from '../sale-lock.js';
import { calculateSaleReturnAmount, mergeQtyByProduct, sumQty } from '../sale-totals.js';
import {
  saleReturnCancelLogEntry,
  saleReturnCreateLogEntry,
  saleReturnUpdateLogEntry,
} from '../sale-audit.js';
import type { AuthUser } from '../../../common/security/auth-context.js';
import { assertCustomerEnabled, lockCustomerRow } from '../../customer/customer-lock.js';
import { withWriteTx } from '../../../common/db/write-tx.js';
import { moveSaleStock } from '../sale-stock.js';

type LockedSaleReturnOrder = {
  returnNo: string;
  status: SaleDocStatus;
  version: number;
  customerId: bigint | null;
  settlement: Settlement;
  returnAmount: string;
};

async function lockEditableSaleReturnOrder(
  tx: Prisma.TransactionClient,
  id: bigint,
  expectedVersion: number | undefined,
  opts: { code: ErrorCode; message: string; versionConflict: { code: ErrorCode; message: string } },
): Promise<LockedSaleReturnOrder> {
  const rows = await tx.$queryRaw<
    Array<{
      returnNo: string;
      status: SaleDocStatus;
      version: number;
      customerId: bigint | null;
      settlement: Settlement;
      returnAmount: string;
    }>
  >`
    SELECT return_no AS "returnNo", status::text AS status, version, customer_id AS "customerId",
           settlement::text AS settlement, return_amount::text AS "returnAmount"
    FROM sale_return_orders WHERE id = ${id} FOR UPDATE
  `;
  if (rows.length === 0) throw new BizException(SALE_RETURN_NOT_FOUND.code, SALE_RETURN_NOT_FOUND.message);
  const row = rows[0];
  const order: LockedSaleReturnOrder = {
    returnNo: row.returnNo,
    status: row.status,
    version: row.version,
    customerId: row.customerId,
    settlement: row.settlement,
    returnAmount: row.returnAmount,
  };
  assertDocEditable(order, (s) => s === SALE_DOC_STATUS.COMPLETED, expectedVersion, opts);
  return order;
}

function saleReturnOrderCommonData(input: {
  customerId: bigint | null;
  settlement: Settlement;
  returnAmount: string;
  returnDate: string;
  remark: string | null | undefined;
  lines: readonly PricedSaleLine[];
}) {
  return {
    customerId: input.customerId,
    settlement: input.settlement,
    returnAmount: input.returnAmount,
    returnDate: parseDate(input.returnDate),
    remark: input.remark,
    items: {
      create: input.lines.map(toSaleItemCreateData),
    },
  };
}

@Injectable()
export class SaleReturnService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly opLog: OperationLogService,
    private readonly querySvc: SaleReturnQueryService,
  ) {}

  async create(dto: SaleReturnCreateDto, operator: AuthUser) {
    const returnNo = await nextOrderNo(this.prisma, 'sale_return_orders');
    return withWriteTx(
      this.prisma,
      saleFkGuard('saleReturnCreate'),
      async (tx) => {
      const customer = dto.customerId != null ? await lockCustomerRow(tx, dto.customerId) : null;
      if (customer) assertCustomerEnabled(customer);
      await lockSaleProducts(tx, dto.items);
      const lines = await buildSaleLines(dto.items, tx);
      const requested = mergeQtyByProduct(lines);
      const returnAmount = calculateSaleReturnAmount(lines);
      const customerId = dto.customerId != null ? toDbId(dto.customerId) : null;
      const settlement: Settlement = dto.customerId == null ? SETTLEMENT.CASH : dto.settlement;
      const created = await tx.saleReturnOrder.create({
        data: {
          returnNo,
          salesOrderId: dto.salesOrderId != null ? toDbId(dto.salesOrderId) : null,
          status: SALE_DOC_STATUS.COMPLETED,
          operatorId: operator.id,
          ...saleReturnOrderCommonData({
            customerId,
            settlement,
            returnAmount,
            returnDate: dto.returnDate,
            remark: dto.remark,
            lines,
          }),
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
          settlement,
          lines: lines.length,
          confirmOverReturn: dto.confirmOverReturn,
        }),
        { tx },
      );
      return { returnNo, id: toWireId(created.id), settlement };
    });
  }

  async update(dto: SaleReturnUpdateDto, operator: AuthUser) {
    return withWriteTx(
      this.prisma,
      saleFkGuard('saleReturnUpdate', SALE_RETURN_VERSION_CONFLICT),
      async (tx) => {
      const requestedCustomerId = dto.customerId;
      const customer = requestedCustomerId != null ? await lockCustomerRow(tx, requestedCustomerId) : null;
      const order = await lockEditableSaleReturnOrder(tx, toDbId(dto.id), dto.expectedVersion, {
        code: ERR.SALE.RETURN_NOT_EDITABLE,
        message: '仅已确认的退货单可编辑',
        versionConflict: SALE_RETURN_VERSION_CONFLICT,
      });
      const retained = requestedCustomerId != null && order.customerId === toDbId(requestedCustomerId);
      if (customer) assertCustomerEnabled(customer, retained);
      const oldItems = await tx.saleReturnItem.findMany({
        where: { returnOrderId: toDbId(dto.id) },
        orderBy: { productId: 'asc' },
      });
      await lockSaleProducts(tx, oldItems, dto.items);
      const lines = await buildSaleLines(dto.items, tx);
      const requested = mergeQtyByProduct(lines);
      const returnAmount = calculateSaleReturnAmount(lines);
      const customerId =
        dto.customerId === undefined
          ? order.customerId
          : dto.customerId === null
            ? null
            : toDbId(dto.customerId);
      const settlement: Settlement =
        customerId == null ? SETTLEMENT.CASH : (dto.settlement ?? order.settlement);
      await moveSaleStock(tx, toDbId(dto.id), INVENTORY_BIZ_TYPES.REVERSE_RETURN, oldItems, operator.id, '退货单修改冲正重出');
      await tx.saleReturnItem.deleteMany({ where: { returnOrderId: toDbId(dto.id) } });
      await tx.saleReturnOrder.update({
        where: { id: toDbId(dto.id), version: dto.expectedVersion },
        data: {
          ...saleReturnOrderCommonData({
            customerId,
            settlement,
            returnAmount,
            returnDate: dto.returnDate,
            remark: dto.remark,
            lines,
          }),
          version: { increment: 1 },
        },
      });
      await moveSaleStock(
        tx,
        toDbId(dto.id),
        INVENTORY_BIZ_TYPES.SALE_RETURN,
        [...requested].map(([productId, qty]) => ({ productId, qty })),
        operator.id,
      );
      await this.opLog.log(
        saleReturnUpdateLogEntry(operator, toDbId(dto.id), order.returnNo, {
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
      return this.querySvc.detail(toDbId(dto.id), tx);
    });
  }

  async cancel(dto: SaleReturnCancelDto, operator: AuthUser) {
    return withWriteTx(
      this.prisma,
      saleFkGuard('saleReturnCancel', SALE_RETURN_VERSION_CONFLICT),
      async (tx) => {
      const order = await lockEditableSaleReturnOrder(tx, toDbId(dto.id), undefined, {
        code: ERR.SALE.RETURN_NOT_CANCELLABLE,
        message: '该退货单已作废',
        versionConflict: SALE_RETURN_VERSION_CONFLICT,
      });
      const items = await tx.saleReturnItem.findMany({
        where: { returnOrderId: toDbId(dto.id) },
        orderBy: { productId: 'asc' },
      });
      await lockSaleProducts(tx, items);
      await moveSaleStock(tx, toDbId(dto.id), INVENTORY_BIZ_TYPES.REVERSE_RETURN, items, operator.id, '作废退货回滚');
      await tx.saleReturnOrder.update({
        where: { id: toDbId(dto.id), version: order.version },
        data: {
          status: SALE_DOC_STATUS.CANCELLED,
          cancelReason: dto.cancelReason,
          cancelledBy: operator.id,
          cancelledAt: new Date(),
          version: { increment: 1 },
        },
      });
      await this.opLog.log(
        saleReturnCancelLogEntry(operator, toDbId(dto.id), order.returnNo, {
          before: { status: order.status, lineCount: items.length },
          cancelReason: dto.cancelReason,
          reversedLines: items.filter((item) => item.productId != null).length,
        }),
        { tx },
      );
      return { success: true as const };
    });
  }
}