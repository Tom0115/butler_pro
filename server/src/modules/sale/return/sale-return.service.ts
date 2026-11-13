import { Injectable } from '@nestjs/common';
import {
  ERR,
  IDEMPOTENCY_SCOPE,
  INVENTORY_BIZ_TYPES,
  LOG_ACTIONS,
  LOG_MODULES,
  SALES_ORDER_STATUS,
} from '@butler/api-contracts';
import type {
  SaleReturnCancelDto,
  SaleReturnCreateDto,
  SaleReturnItemInput,
  SaleReturnUpdateDto,
} from '@butler/api-contracts';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { InventoryService } from '../../inventory/stock/inventory.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { guardDb } from '../../../common/prisma/guard-db.js';
import { assertProductsPresent, PRODUCT_DELETED_ON_WRITE } from '../../../common/utils/product-assert.js';
import { buildItemSearchText, splitAliasText } from '../../../common/utils/search-text.js';
import { nextOrderNo } from '../../../common/utils/order-no.js';
import { add, lineAmount, taxOf, neg, dec, moneyText, qtyText } from '../../../common/utils/money.js';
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

  async create(dto: SaleReturnCreateDto, operator: JwtUserPayload, ip: string) {
    const lines = await this.buildReturnLines(dto.items);
    const requested = this.mergeQtyByProduct(lines);
    const nameOf = new Map(
      lines.filter((l) => l.productId != null).map((l) => [l.productId as number, l.productName]),
    );

    const returnAmount = add(...lines.map((l) => add(l.amount, l.taxAmount)));

    if (dto.salesOrderId != null && !dto.confirmOverReturn) {
      const overMsg = await this.overReturnSummary(BigInt(dto.salesOrderId), requested, nameOf);
      if (overMsg != null) {
        throw new BizException(ERR.ORDER.RETURN_QTY_EXCEEDED, overMsg);
      }
    }

    return withIdempotency(
      this.prisma,
      {
        userId: BigInt(operator.sub),
        scope: IDEMPOTENCY_SCOPE.SALE_RETURN_CREATE,
        key: dto.idempotencyKey,
        requestHash: hashIdempotencyRequest(dto),
      },
      async (tx) => {
        const lockIds = new Set<bigint>();
        for (const l of lines) if (l.productId != null) lockIds.add(BigInt(l.productId));
        await lockProductsForEdit(tx, lockIds);
        const writeLines = await this.buildReturnLines(dto.items, tx);
        const returnNo = await nextOrderNo(tx, 'sale_return_orders');
        const { createdId, settlement } = await guardDb(
          async () => {
            let settlement: 'cash' | 'credit' = dto.customerId == null ? 'cash' : dto.settlement;

            let customerId: bigint | null = dto.customerId != null ? BigInt(dto.customerId) : null;
            if (dto.salesOrderId != null) {
              const so = await tx.salesOrder.findUnique({
                where: { id: BigInt(dto.salesOrderId) },
                select: { status: true, settlement: true, customerId: true },
              });
              if (!so) {
                throw new BizException(ERR.ORDER.NOT_EDITABLE, '关联的原销售单不存在');
              }
              if (so.status === SALES_ORDER_STATUS.CANCELLED) {
                throw new BizException(ERR.ORDER.NOT_EDITABLE, '原销售单已作废，不可退货');
              }
              settlement = so.settlement;
              if (so.customerId == null) {
                customerId = null;
                settlement = 'cash';
              } else if (customerId == null) {
                customerId = so.customerId;
              } else if (customerId !== so.customerId) {
                throw new BizException(
                  ERR.ORDER.NOT_EDITABLE,
                  '退货客户与原销售单客户不一致，请核对后重试',
                );
              }
            }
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
          { fk: PRODUCT_DELETED_ON_WRITE, context: 'saleReturnCreate' },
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
            ip,
          },
          { tx },
        );
        const response = { returnNo, id: Number(createdId), settlement };
        return { response };
      },
    );
  }

  async update(dto: SaleReturnUpdateDto, operator: JwtUserPayload, ip: string) {
    const lines = await this.buildReturnLines(dto.items);
    const requested = this.mergeQtyByProduct(lines);
    const nameOf = new Map(
      lines.filter((l) => l.productId != null).map((l) => [l.productId as number, l.productName]),
    );
    const returnAmount = add(...lines.map((l) => add(l.amount, l.taxAmount)));

    const current = await this.prisma.saleReturnOrder.findUnique({
      where: { id: BigInt(dto.id) },
      select: { salesOrderId: true },
    });
    if (!current) throw new BizException(ERR.ORDER.NOT_EDITABLE, '退货单不存在或已被删除');
    if (current.salesOrderId != null && !dto.confirmOverReturn) {
      const overMsg = await this.overReturnSummary(
        current.salesOrderId,
        requested,
        nameOf,
        dto.id,
      );
      if (overMsg != null) {
        throw new BizException(ERR.ORDER.RETURN_QTY_EXCEEDED, overMsg);
      }
    }

    let reversedCount = 0;
    await runWithConcurrencyRetry(() => this.prisma.$transaction(async (tx) => {
      await applyStatementBudget(tx);
      const order = await tx.saleReturnOrder.findUnique({
        where: { id: BigInt(dto.id) },
        select: { status: true, version: true, salesOrderId: true },
      });
      if (!order) throw new BizException(ERR.ORDER.NOT_EDITABLE, '退货单不存在或已被删除');
      if (order.status !== 'completed') {
        throw new BizException(ERR.ORDER.NOT_EDITABLE, '仅已确认的退货单可编辑');
      }

      if (order.version !== dto.expectedVersion) {
        throw new BizException(ERR.ORDER.NOT_EDITABLE, '单据已被他人修改，请刷新后重试');
      }

      let customerId: bigint | null = dto.customerId != null ? BigInt(dto.customerId) : null;
      let settlement: 'cash' | 'credit' = dto.customerId == null ? 'cash' : dto.settlement;
      if (order.salesOrderId != null) {
        const so = await tx.salesOrder.findUnique({
          where: { id: order.salesOrderId },
          select: { settlement: true, customerId: true },
        });
        if (!so) throw new BizException(ERR.ORDER.NOT_EDITABLE, '关联的原销售单不存在');
        settlement = so.settlement;
        if (so.customerId == null) {
          customerId = null;
          settlement = 'cash';
        } else if (customerId == null) {
          customerId = so.customerId;
        } else if (customerId !== so.customerId) {
          throw new BizException(
            ERR.ORDER.NOT_EDITABLE,
            '退货客户与原销售单客户不一致，请核对后重试',
          );
        }
      }

      const oldItems = await tx.saleReturnItem.findMany({
        where: { returnOrderId: BigInt(dto.id) },
        orderBy: { productId: 'asc' },
      });

      const lockIds = new Set<bigint>();
      for (const i of oldItems) if (i.productId != null) lockIds.add(i.productId);
      for (const l of lines) if (l.productId != null) lockIds.add(BigInt(l.productId));
      await lockProductsForEdit(tx, lockIds);
      const writeLines = await this.buildReturnLines(dto.items, tx);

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
      reversedCount = oldItems.filter((i) => i.productId != null).length;

      await tx.saleReturnItem.deleteMany({ where: { returnOrderId: BigInt(dto.id) } });

      await guardDb(
        () =>
          tx.saleReturnOrder.update({
            where: { id: BigInt(dto.id), version: dto.expectedVersion },
            data: {
              customerId,

              settlement,
              returnAmount: moneyText(returnAmount),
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
    }));
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.SALE,
      action: LOG_ACTIONS.SALES_RETURN_UPDATE,
      targetId: BigInt(dto.id),
      targetDesc: `退货单 ${dto.id}`,
      detail: {
        returnAmount: moneyText(returnAmount),
        returnDate: dto.returnDate,
        lines: lines.length,
        reversedLines: reversedCount,
        confirmOverReturn: dto.confirmOverReturn || undefined,
      },
      ip,
    });
    return this.querySvc.detail(BigInt(dto.id));
  }

  private async overReturnSummary(
    salesOrderId: bigint,
    requested: Map<number, ReturnType<typeof add>>,
    nameOf: Map<number, string>,
    excludeReturnOrderId?: number,
  ): Promise<string | null> {
    const [soldRows, returnedRows] = await Promise.all([
      this.prisma.salesOrderItem.groupBy({
        by: ['productId'],
        where: { salesOrderId, productId: { not: null } },
        _sum: { qty: true },
      }),
      this.prisma.saleReturnItem.groupBy({
        by: ['productId'],
        where: {
          returnOrder: {
            salesOrderId,
            status: 'completed',
            ...(excludeReturnOrderId != null ? { id: { not: BigInt(excludeReturnOrderId) } } : {}),
          },
        },
        _sum: { qty: true },
      }),
    ]);
    const sold = new Map(soldRows.map((r) => [Number(r.productId), dec(r._sum.qty ?? '0')]));
    const returned = new Map(returnedRows.map((r) => [Number(r.productId), dec(r._sum.qty ?? '0')]));
    const overs: string[] = [];
    for (const [productId, qty] of requested) {
      const soldQty = sold.get(productId) ?? dec('0');
      const returnedQty = returned.get(productId) ?? dec('0');
      if (qty.gt(soldQty.minus(returnedQty))) {
        const name = nameOf.get(productId) ?? `商品 ${productId}`;
        overs.push(
          `${name}（原售 ${qtyText(soldQty)}，已退 ${qtyText(returnedQty)}，本次退 ${qtyText(qty)}）`,
        );
      }
    }
    return overs.length > 0 ? `超出可退余量：${overs.join('；')}` : null;
  }

  async cancel(dto: SaleReturnCancelDto, operator: JwtUserPayload, ip: string) {
    await runWithConcurrencyRetry(() => this.prisma.$transaction(async (tx) => {
      await applyStatementBudget(tx);
      const rows = await tx.$queryRaw<Array<{ id: bigint; status: string; version: number }>>`
        SELECT id, status::text AS status, version FROM sale_return_orders WHERE id = ${BigInt(dto.id)} FOR UPDATE
      `;
      if (rows.length === 0) throw new BizException(ERR.ORDER.NOT_EDITABLE, '退货单不存在或已被删除');
      if (rows[0].status !== 'completed') {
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
            where: { id: BigInt(dto.id), version: rows[0].version },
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
    }));
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.SALE,
      action: LOG_ACTIONS.SALES_RETURN_CANCEL,
      targetId: BigInt(dto.id),
      targetDesc: `退货单 ${dto.id}`,
      detail: { cancelReason: dto.cancelReason },
      ip,
    });
    return { success: true as const };
  }

  async markPrinted(id: number) {
    const row = await this.prisma.saleReturnOrder.findUnique({
      where: { id: BigInt(id) },
      include: returnInclude,
    });
    if (!row) throw new BizException(ERR.ORDER.NOT_EDITABLE, '退货单不存在或已被删除');
    if (row.status === 'cancelled') {
      throw new BizException(ERR.ORDER.NOT_EDITABLE, '已作废的退货单不可标记打印');
    }
    if (!row.printed) {
      await this.prisma.saleReturnOrder.update({
        where: { id: BigInt(id) },
        data: { printed: true },
      });
    }
    return saleReturnToDto({ ...row, printed: true });
  }

}
