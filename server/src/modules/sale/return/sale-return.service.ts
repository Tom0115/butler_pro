import { Injectable } from '@nestjs/common';
import { ERR, LOG_ACTIONS, SALE_RETURN_STATUS, SETTLEMENT, type Settlement } from '@butler/api-contracts';
import type {
  SaleReturnCancelDto,
  SaleReturnCreateDto,
  SaleReturnUpdateDto,
} from '@butler/api-contracts';
import { toWireId, toDbId } from '../../../common/utils/wire-id.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { InventoryService } from '../../inventory/stock/inventory.service.js';
import { OperationLogService } from '../../system/operation-log.service.js';
import { SaleReturnQueryService } from './sale-return-query.service.js';
import { nextOrderNo } from '../order-no.js';
import type { AuthUser } from '../../auth/auth.decorators.js';
import { assertCustomerEnabled, lockCustomerRow } from '../../customer/lock-customer.js';
import { withWriteTx } from '../../../common/crud/write-tx.js';
import { buildReturnLines, mergeQtyByProduct } from './sale-return-line-builder.js';
import { saleFkGuard } from '../sale-fk-guard.js';
import {
  addReturnStock,
  calculateSaleReturnAmount,
  collectProductIds,
  lockEditableSaleReturnOrder,
  lockSaleProducts,
  logSaleReturnAction,
  reverseReturnStock,
  saleReturnOrderCommonData,
  sumReturnQty,
} from './sale-return-support.js';

@Injectable()
export class SaleReturnService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryService,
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
      await lockSaleProducts(tx, collectProductIds(dto.items));
      const lines = await buildReturnLines(dto.items, tx);
      const requested = mergeQtyByProduct(lines);
      const returnAmount = calculateSaleReturnAmount(lines);
      const customerId = dto.customerId != null ? toDbId(dto.customerId) : null;
      const settlement: Settlement = dto.customerId == null ? SETTLEMENT.CASH : dto.settlement;
      const created = await tx.saleReturnOrder.create({
        data: {
          returnNo,
          salesOrderId: dto.salesOrderId != null ? toDbId(dto.salesOrderId) : null,
          status: SALE_RETURN_STATUS.COMPLETED,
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
      await addReturnStock(tx, this.inventory, created.id, requested, operator.id);
      await logSaleReturnAction(
        this.opLog,
        operator,
        tx,
        LOG_ACTIONS.SALES_RETURN_CREATE,
        created.id,
        returnNo,
        {
          returnAmount,
          returnDate: dto.returnDate,
          salesOrderId: dto.salesOrderId,
          settlement,
          lines: lines.length,
          confirmOverReturn: dto.confirmOverReturn || undefined,
        },
      );
      return { returnNo, id: toWireId(created.id), settlement };
    });
  }

  async update(dto: SaleReturnUpdateDto, operator: AuthUser) {
    return withWriteTx(
      this.prisma,
      saleFkGuard('saleReturnUpdate', {
        code: ERR.ORDER.NOT_EDITABLE,
        message: '单据已被他人修改，请刷新后重试',
      }),
      async (tx) => {
      const requestedCustomerId = dto.customerId;
      const customer = requestedCustomerId != null ? await lockCustomerRow(tx, requestedCustomerId) : null;
      const order = await lockEditableSaleReturnOrder(tx, toDbId(dto.id), dto.expectedVersion, {
        code: ERR.ORDER.NOT_EDITABLE,
        message: '仅已确认的退货单可编辑',
      });
      const retained = requestedCustomerId != null && order.customerId === toDbId(requestedCustomerId);
      if (customer) assertCustomerEnabled(customer, retained);
      const oldItems = await tx.saleReturnItem.findMany({
        where: { returnOrderId: toDbId(dto.id) },
        orderBy: { productId: 'asc' },
      });
      await lockSaleProducts(tx, collectProductIds(oldItems, dto.items));
      const lines = await buildReturnLines(dto.items, tx);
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
      await reverseReturnStock(tx, this.inventory, toDbId(dto.id), oldItems, operator.id, '退货单修改冲正重出');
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
      await addReturnStock(tx, this.inventory, toDbId(dto.id), requested, operator.id);
      await logSaleReturnAction(
        this.opLog,
        operator,
        tx,
        LOG_ACTIONS.SALES_RETURN_UPDATE,
        toDbId(dto.id),
        order.returnNo,
        {
          before: {
            status: order.status,
            lineCount: oldItems.length,
            returnAmount: order.returnAmount,
            totalQty: sumReturnQty(oldItems),
          },
          after: {
            status: SALE_RETURN_STATUS.COMPLETED,
            lineCount: lines.length,
            returnAmount,
            totalQty: sumReturnQty(lines),
          },
          returnDate: dto.returnDate,
          lines: lines.length,
          reversedLines: oldItems.filter((i) => i.productId != null).length,
          confirmOverReturn: dto.confirmOverReturn || undefined,
        },
      );
      return this.querySvc.detail(toDbId(dto.id), tx);
    });
  }

  async cancel(dto: SaleReturnCancelDto, operator: AuthUser) {
    return withWriteTx(
      this.prisma,
      saleFkGuard('saleReturnCancel', {
        code: ERR.ORDER.NOT_CANCELLABLE,
        message: '单据已被他人修改，请刷新后重试',
      }),
      async (tx) => {
      const order = await lockEditableSaleReturnOrder(tx, toDbId(dto.id), undefined, {
        code: ERR.ORDER.NOT_CANCELLABLE,
        message: '该退货单已作废',
      });
      const items = await tx.saleReturnItem.findMany({
        where: { returnOrderId: toDbId(dto.id) },
        orderBy: { productId: 'asc' },
      });
      await lockSaleProducts(tx, collectProductIds(items));
      await reverseReturnStock(tx, this.inventory, toDbId(dto.id), items, operator.id, '作废退货回滚');
      await tx.saleReturnOrder.update({
        where: { id: toDbId(dto.id), version: order.version },
        data: {
          status: SALE_RETURN_STATUS.CANCELLED,
          cancelReason: dto.cancelReason,
          cancelledBy: operator.id,
          cancelledAt: new Date(),
          version: { increment: 1 },
        },
      });
      await logSaleReturnAction(
        this.opLog,
        operator,
        tx,
        LOG_ACTIONS.SALES_RETURN_CANCEL,
        toDbId(dto.id),
        order.returnNo,
        {
          before: { status: order.status, lineCount: items.length },
          after: { status: SALE_RETURN_STATUS.CANCELLED },
          cancelReason: dto.cancelReason,
          reversedLines: items.filter((item) => item.productId != null).length,
        },
      );
      return { success: true as const };
    });
  }
}