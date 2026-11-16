import { Injectable } from '@nestjs/common';
import {
  ERR,
  IDEMPOTENCY_SCOPE,
  INVENTORY_BIZ_TYPES,
  LOG_ACTIONS,
  LOG_MODULES,
} from '@butler/api-contracts';
import type {
  SaleReturnCancelDto,
  SaleReturnCreateDto,
  SaleReturnItemInput,
  SaleReturnUpdateDto,
} from '@butler/api-contracts';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { toWireId } from '../../../common/utils/wire-id.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { InventoryService } from '../../inventory/stock/inventory.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { guardDb } from '../../../common/prisma/guard-db.js';
import { assertProductsPresent, PRODUCT_DELETED_ON_WRITE } from '../../../common/utils/product-assert.js';
import { buildItemSearchText, splitAliasText } from '../../../common/utils/search-text.js';
import { nextOrderNo } from '../../../common/utils/order-no.js';
import { add, lineAmount, taxOf, neg, moneyText, qtyText } from '../../../common/utils/money.js';
import { parseDate } from '../../../common/utils/date.js';
import { OperationLogService } from '../../system/operation-log.service.js';
import type { JwtUserPayload } from '../../auth/auth.decorators.js';
import { returnInclude, saleReturnToDto } from './sale-return-dto.js';
import { SaleReturnQueryService } from './sale-return-query.service.js';
import { applyStatementBudget } from '../../../common/db/statement-budget.js';
import { withIdempotency } from '../../../common/idempotency-lite/with-idempotency.js';
import { hashIdempotencyRequest } from '../../../common/idempotency-lite/request-hash.js';
import { runWithConcurrencyRetry } from '../../../common/db/tx-retry.js';
import { lockProductsForEdit } from '../../../common/db/lock-products.js';
import { assertCustomerEnabled, lockCustomerRow } from '../../../common/db/lock-customer.js';

const SALE_RETURN_FK_GUARD = {
  fkByField: (field: string) => {
    if (field.includes('product')) return PRODUCT_DELETED_ON_WRITE;
    if (field.includes('customer')) {
      return { code: ERR.CUSTOMER.NOT_FOUND, message: '客户不存在或已被删除，请重新选择' };
    }
    if (field.includes('operator') || field.includes('user')) {
      return { code: ERR.SYSTEM.USER_NOT_FOUND, message: '操作账号不存在，请重新登录' };
    }
    if (field.includes('sales_order')) {
      return {
        code: ERR.ORDER.NOT_EDITABLE,
        message: '原销售单不存在或已被删除；原单仅为可选带数，可直接不关联原单重新提交',
      };
    }
    return undefined;
  },
  fk: PRODUCT_DELETED_ON_WRITE,
};

interface ReturnLine {

  productId: number | null;
  productName: string;
  productCode: string | null;
  brandName: string | null;
  spec: string | null;
  unitName: string | null;

  searchText: string;
  qty: string;

  unitPrice: string;

  discountRate: string;
  taxRate: string;
  amount: string;
  taxAmount: string;

  remark: string | null;
}

@Injectable()
export class SaleReturnService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryService,
    private readonly opLog: OperationLogService,
    private readonly querySvc: SaleReturnQueryService,
  ) {}

  private async buildReturnLines(
    items: SaleReturnItemInput[],
    db: Pick<Prisma.TransactionClient, 'product'> = this.prisma,
  ): Promise<ReturnLine[]> {
    items.forEach((i, idx) => {
      if (i.productId == null && (i.name ?? '').trim() === '') {
        throw new BizException(ERR.VALIDATION.FAILED, `第 ${idx + 1} 行自定义商品名称必填`, [
          { field: `items.${idx}.name`, message: '请输入名称' },
        ]);
      }
    });
    const stdIds = items.map((i) => i.productId).filter((v): v is number => v != null);
    const products = await db.product.findMany({
      where: { id: { in: stdIds.map((v) => BigInt(v)) } },
      select: {
        id: true,
        name: true,
        code: true,
        spec: true,
        aliases: true,
        brand: { select: { name: true } },
        unit: { select: { name: true } },
      },
    });
    assertProductsPresent(
      stdIds,
      products.map((p) => p.id),
    );
    const byId = new Map(products.map((p) => [p.id, p]));
    return items.map((i) => {
      const amount = moneyText(lineAmount(i.unitPrice, i.qty));
      const taxAmount = moneyText(taxOf(amount, i.taxRate));
      const qty = qtyText(i.qty);
      const unitPrice = moneyText(i.unitPrice);
      const taxRate = i.taxRate.toFixed(2);
      const discountRate = i.discountRate.toFixed(2);
      if (i.productId == null) {
        const name = (i.name ?? '').trim();
        const unitName = i.unit?.trim() || null;
        const spec = i.spec?.trim() || null;

        return {
          productId: null,
          productName: name,
          productCode: null,
          brandName: null,
          spec,
          unitName,
          searchText: buildItemSearchText({ name, spec, unit: unitName }),
          qty,
          unitPrice,
          discountRate,
          taxRate,
          amount,
          taxAmount,
          remark: i.remark?.trim() || null,
        };
      }
      const p = byId.get(BigInt(i.productId));
      if (!p) throw new BizException(ERR.PRODUCT.NOT_FOUND, `商品 ${i.productId} 不存在`);
      return {
        productId: i.productId,
        productName: p.name,
        productCode: p.code,
        brandName: p.brand?.name ?? null,
        spec: p.spec,
        unitName: p.unit?.name ?? null,

        searchText: buildItemSearchText({
          name: p.name,
          code: p.code,
          spec: p.spec,
          brandName: p.brand?.name ?? null,
          aliases: splitAliasText(p.aliases),
          unit: p.unit?.name ?? null,
        }),
        qty,
        unitPrice,
        discountRate,
        taxRate,
        amount,
        taxAmount,
        remark: i.remark?.trim() || null,
      };
    });
  }

  private mergeQtyByProduct(lines: ReturnLine[]): Map<number, ReturnType<typeof add>> {
    const m = new Map<number, ReturnType<typeof add>>();
    for (const l of lines) {
      if (l.productId == null) continue;
      m.set(l.productId, add(m.get(l.productId) ?? '0', l.qty));
    }
    return m;
  }

  private async lockReturnOrder(
    tx: Prisma.TransactionClient,
    id: bigint,
  ): Promise<{ status: string; version: number; customerId: bigint | null }> {
    const rows = await tx.$queryRaw<
      Array<{ status: string; version: number; customerId: bigint | null }>
    >`
      SELECT status::text AS status, version, customer_id AS "customerId" FROM sale_return_orders WHERE id = ${id} FOR UPDATE
    `;
    if (rows.length === 0) throw new BizException(ERR.ORDER.NOT_EDITABLE, '退货单不存在或已被删除');
    return rows[0];
  }

  async create(dto: SaleReturnCreateDto, operator: JwtUserPayload) {
    return withIdempotency(
      this.prisma,
      {
        userId: BigInt(operator.sub),
        scope: IDEMPOTENCY_SCOPE.SALE_RETURN_CREATE,
        key: dto.idempotencyKey,
        requestHash: hashIdempotencyRequest(dto),
      },
      async (tx, returnNo) => {
        const customer = dto.customerId != null ? await lockCustomerRow(tx, dto.customerId) : null;
        if (customer) assertCustomerEnabled(customer);
        const lockIds = new Set<bigint>();
        for (const i of dto.items) if (i.productId != null) lockIds.add(BigInt(i.productId));
        await lockProductsForEdit(tx, lockIds);
        const writeLines = await this.buildReturnLines(dto.items, tx);
        const requested = this.mergeQtyByProduct(writeLines);
        const returnAmount = add(...writeLines.map((l) => add(l.amount, l.taxAmount)));
        const { createdId, settlement } = await guardDb(
          async () => {
            const settlement: 'cash' | 'credit' = dto.customerId == null ? 'cash' : dto.settlement;
            const customerId = dto.customerId != null ? BigInt(dto.customerId) : null;
            const created = await tx.saleReturnOrder.create({
              data: {
                returnNo,
                salesOrderId: dto.salesOrderId != null ? BigInt(dto.salesOrderId) : null,
                customerId,
                status: 'completed',
                settlement,
                returnAmount: moneyText(returnAmount),
                returnDate: parseDate(dto.returnDate),
                remark: dto.remark,
                operatorId: BigInt(operator.sub),
                items: {
                  create: writeLines.map((l) => ({
                    productId: l.productId,
                    productName: l.productName,
                    productCode: l.productCode,
                    brandName: l.brandName,
                    spec: l.spec,
                    unitName: l.unitName,
                    searchText: l.searchText,
                    qty: l.qty,
                    unitPrice: l.unitPrice,
                    discountRate: l.discountRate,
                    amount: l.amount,
                    taxRate: l.taxRate,
                    taxAmount: l.taxAmount,
                    remark: l.remark,
                  })),
                },
              },
              select: { id: true },
            });

            const ordered = [...requested.entries()].sort((a, b) => a[0] - b[0]);
            for (const [productId, qty] of ordered) {
              await this.inventory.changeStock(tx, {
                productId: BigInt(productId),
                changeQty: qty,
                bizType: INVENTORY_BIZ_TYPES.SALE_RETURN,
                bizId: created.id,
                operatorId: BigInt(operator.sub),
              });
            }
            return { createdId: created.id, settlement };
          },
          { ...SALE_RETURN_FK_GUARD, context: 'saleReturnCreate' },
        );
        await this.opLog.log(
          {
            userId: BigInt(operator.sub),
            username: operator.username,
            module: LOG_MODULES.SALE,
            action: LOG_ACTIONS.SALES_RETURN_CREATE,
            targetId: createdId,
            targetDesc: `退货单 ${returnNo}`,
            detail: {
              returnAmount: moneyText(returnAmount),
              returnDate: dto.returnDate,
              salesOrderId: dto.salesOrderId,
              settlement,
              confirmOverReturn: dto.confirmOverReturn || undefined,
            },
          },
          { tx },
        );
        return { response: { returnNo, id: toWireId(createdId), settlement } };
      },
      () => nextOrderNo(this.prisma, 'sale_return_orders'),
    );
  }

  async update(dto: SaleReturnUpdateDto, operator: JwtUserPayload) {
    const requestedProductIds = dto.items
      .map((i) => i.productId)
      .filter((v): v is number => v != null);
    if (requestedProductIds.length > 0) {
      const foundProducts = await this.prisma.product.findMany({
        where: { id: { in: requestedProductIds.map((id) => BigInt(id)) } },
        select: { id: true },
      });
      assertProductsPresent(
        requestedProductIds,
        foundProducts.map((p) => p.id),
      );
    }

    return runWithConcurrencyRetry(() =>
      this.prisma.$transaction(async (tx) => {
        await applyStatementBudget(tx);
        const customer = dto.customerId != null ? await lockCustomerRow(tx, dto.customerId) : null;
        const order = await this.lockReturnOrder(tx, BigInt(dto.id));
        const retained = dto.customerId != null && order.customerId === BigInt(dto.customerId);
        if (customer) assertCustomerEnabled(customer, retained);
        if (order.status !== 'completed') {
          throw new BizException(ERR.ORDER.NOT_EDITABLE, '仅已确认的退货单可编辑');
        }
        if (order.version !== dto.expectedVersion) {
          throw new BizException(ERR.ORDER.NOT_EDITABLE, '单据已被他人修改，请刷新后重试');
        }

        const oldItems = await tx.saleReturnItem.findMany({
          where: { returnOrderId: BigInt(dto.id) },
          orderBy: { productId: 'asc' },
        });

        const lockIds = new Set<bigint>();
        for (const i of oldItems) if (i.productId != null) lockIds.add(i.productId);
        for (const i of dto.items) if (i.productId != null) lockIds.add(BigInt(i.productId));
        await lockProductsForEdit(tx, lockIds);
        const writeLines = await this.buildReturnLines(dto.items, tx);
        const requested = this.mergeQtyByProduct(writeLines);
        const returnAmount = moneyText(add(...writeLines.map((l) => add(l.amount, l.taxAmount))));
        const customerId = dto.customerId != null ? BigInt(dto.customerId) : null;
        const settlement: 'cash' | 'credit' = dto.customerId == null ? 'cash' : dto.settlement;

        for (const i of oldItems) {
          if (i.productId == null) continue;
          await this.inventory.changeStock(tx, {
            productId: i.productId,
            changeQty: neg(i.qty),
            bizType: INVENTORY_BIZ_TYPES.REVERSE_RETURN,
            bizId: BigInt(dto.id),
            operatorId: BigInt(operator.sub),
            remark: '退货单修改冲正重出',
          });
        }
        const reversedCount = oldItems.filter((i) => i.productId != null).length;

        await tx.saleReturnItem.deleteMany({ where: { returnOrderId: BigInt(dto.id) } });

        await guardDb(
          () =>
            tx.saleReturnOrder.update({
              where: { id: BigInt(dto.id), version: dto.expectedVersion },
              data: {
                customerId,
                settlement,
                returnAmount,
                returnDate: parseDate(dto.returnDate),
                remark: dto.remark,
                printed: false,
                version: { increment: 1 },
                items: {
                  create: writeLines.map((l) => ({
                    productId: l.productId,
                    productName: l.productName,
                    productCode: l.productCode,
                    brandName: l.brandName,
                    spec: l.spec,
                    unitName: l.unitName,
                    searchText: l.searchText,
                    qty: l.qty,
                    unitPrice: l.unitPrice,
                    discountRate: l.discountRate,
                    amount: l.amount,
                    taxRate: l.taxRate,
                    taxAmount: l.taxAmount,
                    remark: l.remark,
                  })),
                },
              },
            }),
          {
            ...SALE_RETURN_FK_GUARD,
            context: 'saleReturnUpdate',
            notFound: {
              code: ERR.ORDER.NOT_EDITABLE,
              message: '单据已被他人修改，请刷新后重试',
            },
          },
        );

        const ordered = [...requested.entries()].sort((a, b) => a[0] - b[0]);
        for (const [productId, qty] of ordered) {
          await this.inventory.changeStock(tx, {
            productId: BigInt(productId),
            changeQty: qty,
            bizType: INVENTORY_BIZ_TYPES.SALE_RETURN,
            bizId: BigInt(dto.id),
            operatorId: BigInt(operator.sub),
          });
        }

        await this.opLog.log(
          {
            userId: BigInt(operator.sub),
            username: operator.username,
            module: LOG_MODULES.SALE,
            action: LOG_ACTIONS.SALES_RETURN_UPDATE,
            targetId: BigInt(dto.id),
            targetDesc: `退货单 ${dto.id}`,
            detail: {
              returnAmount,
              returnDate: dto.returnDate,
              lines: writeLines.length,
              reversedLines: reversedCount,
              confirmOverReturn: dto.confirmOverReturn || undefined,
            },
          },
          { tx },
        );
        return this.querySvc.detail(BigInt(dto.id), tx);
      }),
    );
  }

  async cancel(dto: SaleReturnCancelDto, operator: JwtUserPayload) {
    return runWithConcurrencyRetry(() =>
      this.prisma.$transaction(async (tx) => {
        await applyStatementBudget(tx);
        const order = await this.lockReturnOrder(tx, BigInt(dto.id));
        if (order.status !== 'completed') {
          throw new BizException(ERR.ORDER.NOT_CANCELLABLE, '该退货单已作废');
        }
        const items = await tx.saleReturnItem.findMany({
          where: { returnOrderId: BigInt(dto.id) },
          orderBy: { productId: 'asc' },
        });
        for (const item of items) {
          if (item.productId == null) continue;
          await this.inventory.changeStock(tx, {
            productId: item.productId,
            changeQty: neg(item.qty),
            bizType: INVENTORY_BIZ_TYPES.REVERSE_RETURN,
            bizId: BigInt(dto.id),
            operatorId: BigInt(operator.sub),
            remark: '作废退货回滚',
          });
        }

        await guardDb(
          () =>
            tx.saleReturnOrder.update({
              where: { id: BigInt(dto.id), version: order.version },
              data: {
                status: 'cancelled',
                cancelReason: dto.cancelReason,
                cancelledBy: BigInt(operator.sub),
                cancelledAt: new Date(),
                version: { increment: 1 },
              },
            }),
          {
            context: 'saleReturnCancel',
            notFound: {
              code: ERR.ORDER.NOT_CANCELLABLE,
              message: '单据已被他人修改，请刷新后重试',
            },
          },
        );

        await this.opLog.log(
          {
            userId: BigInt(operator.sub),
            username: operator.username,
            module: LOG_MODULES.SALE,
            action: LOG_ACTIONS.SALES_RETURN_CANCEL,
            targetId: BigInt(dto.id),
            targetDesc: '退货单 ' + dto.id,
            detail: {
              before: { status: order.status, lineCount: items.length },
              after: { status: 'cancelled' },
              cancelReason: dto.cancelReason,
              reversedLines: items.filter((i) => i.productId != null).length,
            },
          },
          { tx },
        );
        return { success: true as const };
      }),
    );
  }

  async markPrinted(id: number, operator: JwtUserPayload) {
    return this.prisma.$transaction(async (tx) => {
      let row = await tx.saleReturnOrder.findUnique({
        where: { id: BigInt(id) },
        include: returnInclude,
      });
      if (!row) throw new BizException(ERR.ORDER.NOT_EDITABLE, '退货单不存在或已被删除');
      if (row.status === 'cancelled') {
        throw new BizException(ERR.ORDER.NOT_EDITABLE, '已作废的退货单不可标记打印');
      }
      if (!row.printed) {
        const updated = await tx.saleReturnOrder.updateMany({
          where: { id: BigInt(id), status: 'completed', printed: false },
          data: { printed: true },
        });
        if (updated.count === 0) {
          row = await tx.saleReturnOrder.findUnique({
            where: { id: BigInt(id) },
            include: returnInclude,
          });
          if (!row) throw new BizException(ERR.ORDER.NOT_EDITABLE, '退货单不存在或已被删除');
          if (row.status === 'cancelled') {
            throw new BizException(ERR.ORDER.NOT_EDITABLE, '已作废的退货单不可标记打印');
          }
        } else {
          await this.opLog.log(
            {
              userId: BigInt(operator.sub),
              username: operator.username,
              module: LOG_MODULES.SALE,
              action: LOG_ACTIONS.SALES_RETURN_PRINT,
              targetId: BigInt(id),
              targetDesc: '退货单 ' + row.returnNo,
              detail: { printed: true },
            },
            { tx },
          );
        }
      }
      return saleReturnToDto({ ...row, printed: true });
    });
  }

}
