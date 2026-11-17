import { Injectable } from '@nestjs/common';
import { ERR, IDEMPOTENCY_SCOPE, LOG_ACTIONS } from '@butler/api-contracts';
import type {
  SalesCancelDto,
  SalesCreateDto,
  SalesInvoiceUpdateDto,
  SalesUpdateDto,
} from '@butler/api-contracts';
import { PrismaService } from '../../prisma/prisma.service.js';
import { InventoryService } from '../../inventory/stock/inventory.service.js';
import { guardDb } from '../../../common/prisma/guard-db.js';
import { nextOrderNo } from '../../../common/utils/order-no.js';
import { OperationLogService } from '../../system/operation-log.service.js';
import { SaleOutboundService } from './sale-outbound.service.js';
import { SaleQueryService } from './sale-query.service.js';
import { type JwtUserPayload } from '../../auth/auth.decorators.js';
import { withIdempotency } from '../../../common/idempotency-lite/with-idempotency.js';
import { hashIdempotencyRequest } from '../../../common/idempotency-lite/request-hash.js';
import { assertCustomerEnabled, lockCustomerRow } from '../../../common/db/lock-customer.js';
import { buildSaleLines } from './sale-line-builder.js';
import {
  calculateSaleOrderTotals,
  collectProductIds,
  lockEditableSaleOrder,
  lockSaleProducts,
  logSaleAction,
  reverseSaleStock,
  saleOrderCommonData,
  saleOrderFkGuard,
  sumSaleQty,
  withSaleWriteTx,
} from './sale-order-support.js';

@Injectable()
export class SaleService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryService,
    private readonly opLog: OperationLogService,
    private readonly outboundSvc: SaleOutboundService,
    private readonly querySvc: SaleQueryService,
  ) {}

  async create(dto: SalesCreateDto, operator: JwtUserPayload) {
    return withIdempotency(
      this.prisma,
      {
        userId: BigInt(operator.sub),
        scope: IDEMPOTENCY_SCOPE.SALE_CREATE,
        key: dto.idempotencyKey,
        requestHash: hashIdempotencyRequest(dto),
      },
      async (tx, orderNo) => {
        const customer = dto.customerId != null ? await lockCustomerRow(tx, dto.customerId) : null;
        if (customer) assertCustomerEnabled(customer);
        await lockSaleProducts(tx, collectProductIds(dto.items));
        const lines = await buildSaleLines(dto.items, tx);
        const totals = calculateSaleOrderTotals(lines, dto.discountAmount);
        const customerId = dto.customerId != null ? BigInt(dto.customerId) : null;
        const settlement = dto.customerId == null ? 'cash' : dto.settlement;
        const created = await guardDb(
          () =>
            tx.salesOrder.create({
              data: {
                orderNo,
                status: 'completed',
                creatorId: BigInt(operator.sub),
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
            }),
          saleOrderFkGuard('salesCreate'),
        );
        await this.outboundSvc.outbound(tx, created.id, lines, BigInt(operator.sub));
        await logSaleAction(
          this.opLog,
          operator,
          tx,
          LOG_ACTIONS.SALES_CREATE,
          created.id,
          `销售单 ${created.orderNo}`,
          { totalAmount: totals.totalAmount, discountAmount: totals.discount, lines: lines.length },
        );
        return { response: await this.querySvc.detail(created.id, tx) };
      },
      () => nextOrderNo(this.prisma, 'sales_orders'),
    );
  }

  async update(dto: SalesUpdateDto, operator: JwtUserPayload) {
    return withSaleWriteTx(this.prisma, async (tx) => {
      const requestedCustomerId = dto.customerId;
      const customer = requestedCustomerId != null ? await lockCustomerRow(tx, requestedCustomerId) : null;
      const locked = await lockEditableSaleOrder(tx, dto.id, dto.expectedVersion, {
        code: ERR.ORDER.NOT_EDITABLE,
        message: '仅已出库的销售单可编辑',
      });
      if (customer) {
        const retained = requestedCustomerId != null && locked.customerId === BigInt(requestedCustomerId);
        assertCustomerEnabled(customer, retained);
      }
      const items = await tx.salesOrderItem.findMany({
        where: { salesOrderId: BigInt(dto.id) },
        orderBy: { productId: 'asc' },
      });
      await lockSaleProducts(tx, collectProductIds(items, dto.items));
      const lines = await buildSaleLines(dto.items, tx);
      const effectiveDiscount = dto.discountAmount ?? locked.discountAmount ?? '0';
      const totals = calculateSaleOrderTotals(lines, effectiveDiscount);
      const nextCustomerId =
        dto.customerId === undefined
          ? locked.customerId
          : dto.customerId === null
            ? null
            : BigInt(dto.customerId);
      const nextSettlement: 'cash' | 'credit' =
        nextCustomerId == null ? 'cash' : (dto.settlement ?? locked.settlement);
      await reverseSaleStock(tx, this.inventory, BigInt(dto.id), items, BigInt(operator.sub), '单据修改冲正重出');
      const reversedCount = items.filter((i) => i.productId != null).length;
      await tx.salesOrderItem.deleteMany({ where: { salesOrderId: BigInt(dto.id) } });
      await guardDb(
        () =>
          tx.salesOrder.update({
            where: { id: BigInt(dto.id), version: dto.expectedVersion },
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
          }),
        saleOrderFkGuard('salesUpdate', {
          code: ERR.ORDER.NOT_EDITABLE,
          message: '单据已被他人修改，请刷新后重试',
        }),
      );
      await this.outboundSvc.outbound(tx, BigInt(dto.id), lines, BigInt(operator.sub));
      await logSaleAction(
        this.opLog,
        operator,
        tx,
        LOG_ACTIONS.SALES_UPDATE,
        BigInt(dto.id),
        `销售单 ${locked.orderNo}`,
        {
          before: {
            status: locked.status,
            lineCount: items.length,
            totalAmount: locked.totalAmount,
            totalQty: sumSaleQty(items),
          },
          after: {
            status: 'completed',
            lineCount: lines.length,
            totalAmount: totals.totalAmount,
            totalQty: sumSaleQty(lines),
          },
          totalAmount: totals.totalAmount,
          lines: lines.length,
          reversedLines: reversedCount,
        },
      );
      return this.querySvc.detail(BigInt(dto.id), tx);
    });
  }

  async cancel(dto: SalesCancelDto, operator: JwtUserPayload) {
    return withSaleWriteTx(this.prisma, async (tx) => {
      const locked = await lockEditableSaleOrder(tx, dto.id, undefined, {
        code: ERR.ORDER.NOT_CANCELLABLE,
        message: '该销售单已作废',
      });
      const items = await tx.salesOrderItem.findMany({
        where: { salesOrderId: BigInt(dto.id) },
        orderBy: { productId: 'asc' },
      });
      await lockSaleProducts(tx, collectProductIds(items));
      await reverseSaleStock(tx, this.inventory, BigInt(dto.id), items, BigInt(operator.sub), '销售单作废回滚');
      await guardDb(
        () =>
          tx.salesOrder.update({
            where: { id: BigInt(dto.id), version: locked.version },
            data: {
              status: 'cancelled',
              cancelReason: dto.cancelReason,
              cancelledBy: BigInt(operator.sub),
              cancelledAt: new Date(),
              version: { increment: 1 },
            },
          }),
        saleOrderFkGuard('salesCancel', {
          code: ERR.ORDER.NOT_CANCELLABLE,
          message: '单据已被他人修改，请刷新后重试',
        }),
      );
      await logSaleAction(
        this.opLog,
        operator,
        tx,
        LOG_ACTIONS.SALES_CANCEL,
        BigInt(dto.id),
        `销售单 ${locked.orderNo}`,
        {
          before: { status: locked.status, lineCount: items.length },
          after: { status: 'cancelled' },
          cancelReason: dto.cancelReason,
          reversedLines: items.filter((i) => i.productId != null).length,
        },
      );
      return { success: true as const };
    });
  }

  async invoiceUpdate(dto: SalesInvoiceUpdateDto, operator: JwtUserPayload) {
    return withSaleWriteTx(this.prisma, async (tx) => {
      const locked = await lockEditableSaleOrder(tx, dto.id, dto.expectedVersion, {
        code: ERR.ORDER.NOT_EDITABLE,
        message: '仅已出库的销售单可标记开票',
      });
      await guardDb(
        () =>
          tx.salesOrder.update({
            where: { id: BigInt(dto.id), version: dto.expectedVersion },
            data: {
              invoiceType: dto.invoiced ? 'general' : 'none',
              invoiceNo: null,
              invoiceDate: null,
              version: { increment: 1 },
            },
          }),
        saleOrderFkGuard('salesInvoiceUpdate', {
          code: ERR.ORDER.NOT_EDITABLE,
          message: '单据已被他人修改，请刷新后重试',
        }),
      );
      await logSaleAction(
        this.opLog,
        operator,
        tx,
        LOG_ACTIONS.SALES_INVOICE_UPDATE,
        BigInt(dto.id),
        `销售单 ${locked.orderNo}${dto.invoiced ? ' 标记已开票' : ' 取消开票标记'}`,
        {
          before: { invoiced: locked.invoiceType !== 'none' },
          after: { invoiced: dto.invoiced },
        },
      );
      return this.querySvc.detail(BigInt(dto.id), tx);
    });
  }
}