import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma-client/client.js';
import {
  CUSTOMER_STATUS,
  ERR,
  IDEMPOTENCY_SCOPE,
  INVENTORY_BIZ_TYPES,
  LOG_ACTIONS,
  LOG_MODULES,
} from '@butler/api-contracts';
import type {
  SalesCancelDto,
  SalesCreateDto,
  SalesInvoiceUpdateDto,
  SalesUpdateDto,
} from '@butler/api-contracts';
import { PrismaService } from '../../prisma/prisma.service.js';
import { InventoryService } from '../../inventory/stock/inventory.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { guardDb } from '../../../common/prisma/guard-db.js';
import { nextOrderNo } from '../../../common/utils/order-no.js';
import { lineAmount, taxOf, moneyText } from '../../../common/utils/money.js';
import { parseDate } from '../../../common/utils/date.js';
import { assertNoDuplicateProductIds } from '../../../common/utils/order-items.js';
import { assertProductsPresent, PRODUCT_DELETED_ON_WRITE } from '../../../common/utils/product-assert.js';
import { buildItemSearchText, splitAliasText } from '../../../common/utils/search-text.js';
import { OperationLogService } from '../../system/operation-log.service.js';
import { SaleOutboundService, type SaleOutboundLine } from './sale-outbound.service.js';
import { applyOrderDiscount } from '../rules/sale-discount.rules.js';
import { saleHeadDto } from './sale-dto.js';
import { saleItemCreateData, computeSaleTotals } from '../rules/sale-items.js';
import { SaleQueryService } from './sale-query.service.js';
import { type JwtUserPayload } from '../../auth/auth.decorators.js';
import { applyStatementBudget } from '../../../common/db/statement-budget.js';
import { withIdempotency } from '../../../common/idempotency-lite/with-idempotency.js';
import { hashIdempotencyRequest } from '../../../common/idempotency-lite/request-hash.js';
import { runWithConcurrencyRetry } from '../../../common/db/tx-retry.js';
import { lockProductsForEdit } from '../../../common/db/lock-products.js';

type Tx = Prisma.TransactionClient;

const SALE_ORDER_FK_GUARD = {
  fkByField: (field: string) => {
    if (field.includes('product')) return PRODUCT_DELETED_ON_WRITE;
    if (field.includes('customer')) {
      return { code: ERR.CUSTOMER.NOT_FOUND, message: '客户不存在或已被删除，请重新选择' };
    }
    if (field.includes('creator') || field.includes('user')) {
      return { code: ERR.SYSTEM.USER_NOT_FOUND, message: '操作账号不存在，请重新登录' };
    }
    return undefined;
  },
  fk: PRODUCT_DELETED_ON_WRITE,
};

@Injectable()
export class SaleService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryService,
    private readonly opLog: OperationLogService,
    private readonly outboundSvc: SaleOutboundService,
    private readonly querySvc: SaleQueryService,
  ) {}

  async create(dto: SalesCreateDto, operator: JwtUserPayload, ip: string) {
    return withIdempotency(
      this.prisma,
      {
        userId: BigInt(operator.sub),
        scope: IDEMPOTENCY_SCOPE.SALE_CREATE,
        key: dto.idempotencyKey,
        requestHash: hashIdempotencyRequest(dto),
      },
      async (tx, orderNo) => {
        const customer = dto.customerId != null ? await this.lockCustomer(tx, dto.customerId) : null;
        if (customer) this.assertCustomerEnabled(customer);

        const lockIds = new Set<bigint>();
        for (const i of dto.items) if (i.productId != null) lockIds.add(BigInt(i.productId));
        await lockProductsForEdit(tx, lockIds);

        const lines = await this.buildLines(dto.items, tx);
        const { gross, taxTotal } = computeSaleTotals(lines);
        const { discount, net } = applyOrderDiscount(gross, dto.discountAmount);
        const totalAmount = net;

        const created = await guardDb(
          () =>
            tx.salesOrder.create({
              data: {
                orderNo,
                customerId: dto.customerId != null ? BigInt(dto.customerId) : null,
                status: 'completed',

                settlement: dto.customerId == null ? 'cash' : dto.settlement,
                totalAmount,
                taxTotal,
                discountAmount: discount,
                saleDate: parseDate(dto.saleDate),

                remark: dto.remark,
                creatorId: BigInt(operator.sub),
                items: {
                  create: lines.map(saleItemCreateData),
                },
              },
            }),
          { ...SALE_ORDER_FK_GUARD, context: 'salesCreate' },
        );
        await this.outboundSvc.outbound(tx, created.id, lines, BigInt(operator.sub));
        await this.opLog.log(
          {
            userId: BigInt(operator.sub),
            username: operator.username,
            module: LOG_MODULES.SALE,
            action: LOG_ACTIONS.SALES_CREATE,
            targetId: created.id,
            targetDesc: `销售单 ${created.orderNo}`,
            detail: { totalAmount, discountAmount: discount, lines: lines.length },
            ip,
          },
          { tx },
        );
        const response = await this.querySvc.detail(created.id, tx);
        return { response };
      },
      () => nextOrderNo(this.prisma, 'sales_orders'),
    );
  }

  async update(dto: SalesUpdateDto, operator: JwtUserPayload, ip: string) {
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

    return runWithConcurrencyRetry(() => this.prisma.$transaction(async (tx) => {
      await applyStatementBudget(tx);
      const customer = dto.customerId != null ? await this.lockCustomer(tx, dto.customerId) : null;
      const locked = await this.lockOrder(tx, dto.id);
      if (customer) {
        const retained = locked.customerId === BigInt(dto.customerId as number);
        this.assertCustomerEnabled(customer, retained);
      }
      if (locked.status !== 'completed') {
        throw new BizException(ERR.ORDER.NOT_EDITABLE, '仅已出库的销售单可编辑');
      }

      if (locked.version !== dto.expectedVersion) {
        throw new BizException(ERR.ORDER.NOT_EDITABLE, '单据已被他人修改，请刷新后重试');
      }

      const items = await tx.salesOrderItem.findMany({
        where: { salesOrderId: BigInt(dto.id) },
        orderBy: { productId: 'asc' },
      });

      const lockIds = new Set<bigint>();
      for (const i of items) if (i.productId != null) lockIds.add(i.productId);
      for (const i of dto.items) if (i.productId != null) lockIds.add(BigInt(i.productId));
      await lockProductsForEdit(tx, lockIds);

      const lines = await this.buildLines(dto.items, tx);
      const { gross, taxTotal } = computeSaleTotals(lines);
      const { discount, net } = applyOrderDiscount(gross, dto.discountAmount);
      const totalAmount = net;

      for (const i of items) {

        if (i.productId == null) continue;
        await this.inventory.changeStock(tx, {
          productId: i.productId,
          changeQty: i.qty,
          bizType: INVENTORY_BIZ_TYPES.REVERSE_SALE,
          bizId: BigInt(dto.id),
          operatorId: BigInt(operator.sub),
          remark: '单据修改冲正重出',
        });
      }
      const reversedCount = items.length;

      await tx.salesOrderItem.deleteMany({ where: { salesOrderId: BigInt(dto.id) } });

      await guardDb(
        () =>
          tx.salesOrder.update({
            where: { id: BigInt(dto.id), version: dto.expectedVersion },
            data: {
              customerId: dto.customerId != null ? BigInt(dto.customerId) : null,

              settlement: dto.customerId == null ? 'cash' : dto.settlement,
              totalAmount,
              taxTotal,
              discountAmount: discount,
              saleDate: parseDate(dto.saleDate),
              remark: dto.remark,

              printed: false,
              version: { increment: 1 },
              items: {
                create: lines.map(saleItemCreateData),
              },
            },
          }),
        {
          ...SALE_ORDER_FK_GUARD,
          context: 'salesUpdate',
          notFound: { code: ERR.ORDER.NOT_EDITABLE, message: '单据已被他人修改，请刷新后重试' },
        },
      );

      await this.outboundSvc.outbound(tx, BigInt(dto.id), lines, BigInt(operator.sub));
      await this.opLog.log(
        {
          userId: BigInt(operator.sub),
          username: operator.username,
          module: LOG_MODULES.SALE,
          action: LOG_ACTIONS.SALES_UPDATE,
          targetId: BigInt(dto.id),
          targetDesc: '销售单 ' + dto.id,
          detail: { totalAmount, lines: lines.length, reversedLines: reversedCount },
          ip,
        },
        { tx },
      );
      return this.querySvc.detail(BigInt(dto.id), tx);
    }));
  }

  async cancel(dto: SalesCancelDto, operator: JwtUserPayload, ip: string) {
    return runWithConcurrencyRetry(() => this.prisma.$transaction(async (tx) => {
      await applyStatementBudget(tx);
      const locked = await this.lockOrder(tx, dto.id);
      if (locked.status !== 'completed') {
        throw new BizException(ERR.ORDER.NOT_CANCELLABLE, '该销售单已作废');
      }

      const items = await tx.salesOrderItem.findMany({
        where: { salesOrderId: BigInt(dto.id) },
        orderBy: { productId: 'asc' },
      });
      for (const i of items) {

        if (i.productId == null) continue;
        await this.inventory.changeStock(tx, {
          productId: i.productId,
          changeQty: i.qty,
          bizType: INVENTORY_BIZ_TYPES.REVERSE_SALE,
          bizId: BigInt(dto.id),
          operatorId: BigInt(operator.sub),
          remark: '销售单作废回滚',
        });
      }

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
        {
          context: 'salesCancel',
          notFound: { code: ERR.ORDER.NOT_CANCELLABLE, message: '单据已被他人修改，请刷新后重试' },
        },
      );
      await this.opLog.log(
        {
          userId: BigInt(operator.sub),
          username: operator.username,
          module: LOG_MODULES.SALE,
          action: LOG_ACTIONS.SALES_CANCEL,
          targetId: BigInt(dto.id),
          targetDesc: '销售单 ' + dto.id,
          detail: { cancelReason: dto.cancelReason },
          ip,
        },
        { tx },
      );
      return { success: true as const };
    }));
  }

  async invoiceUpdate(dto: SalesInvoiceUpdateDto, operator: JwtUserPayload, ip: string) {
    return runWithConcurrencyRetry(() => this.prisma.$transaction(async (tx) => {
      await applyStatementBudget(tx);
      const locked = await this.lockOrder(tx, dto.id);
      if (locked.status === 'cancelled') {
        throw new BizException(ERR.ORDER.NOT_EDITABLE, '已作废的销售单不可标记开票');
      }
      if (locked.version !== dto.expectedVersion) {
        throw new BizException(ERR.ORDER.NOT_EDITABLE, '单据已被他人修改，请刷新后重试');
      }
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
        {
          context: 'salesInvoiceUpdate',
          notFound: { code: ERR.ORDER.NOT_EDITABLE, message: '单据已被他人修改，请刷新后重试' },
        },
      );
      await this.opLog.log(
        {
          userId: BigInt(operator.sub),
          username: operator.username,
          module: LOG_MODULES.SALE,
          action: LOG_ACTIONS.SALES_UPDATE,
          targetId: BigInt(dto.id),
          targetDesc: '销售单 ' + dto.id + (dto.invoiced ? ' 标记已开票' : ' 取消开票标记'),
          detail: { invoiced: dto.invoiced },
          ip,
        },
        { tx },
      );
      return this.querySvc.detail(BigInt(dto.id), tx);
    }));
  }

  async markPrinted(id: number, operator: JwtUserPayload, ip: string) {
    return this.prisma.$transaction(async (tx) => {
      let row = await tx.salesOrder.findUnique({
        where: { id: BigInt(id) },
        include: { customer: { select: { name: true } }, creator: { select: { name: true } } },
      });
      if (!row) throw new BizException(ERR.ORDER.NOT_EDITABLE, '销售单不存在或已被删除');
      if (row.status === 'cancelled') {
        throw new BizException(ERR.ORDER.NOT_EDITABLE, '已作废的销售单不可标记打印');
      }
      if (!row.printed) {
        const updated = await tx.salesOrder.updateMany({
          where: { id: BigInt(id), status: 'completed', printed: false },
          data: { printed: true },
        });
        if (updated.count === 0) {
          row = await tx.salesOrder.findUnique({
            where: { id: BigInt(id) },
            include: { customer: { select: { name: true } }, creator: { select: { name: true } } },
          });
          if (!row) throw new BizException(ERR.ORDER.NOT_EDITABLE, '销售单不存在或已被删除');
          if (row.status === 'cancelled') {
            throw new BizException(ERR.ORDER.NOT_EDITABLE, '已作废的销售单不可标记打印');
          }
        } else {
          await this.opLog.log(
            {
              userId: BigInt(operator.sub),
              username: operator.username,
              module: LOG_MODULES.SALE,
              action: LOG_ACTIONS.SALES_PRINT,
              targetId: BigInt(id),
              targetDesc: '销售单 ' + row.orderNo,
              detail: { printed: true },
              ip,
            },
            { tx },
          );
        }
      }
      return saleHeadDto({ ...row, printed: true });
    });
  }

  private async lockCustomer(
    tx: Pick<Prisma.TransactionClient, '$queryRaw'>,
    customerId: number,
  ): Promise<{ id: bigint; status: string }> {
    const rows = await tx.$queryRaw<Array<{ id: bigint; status: string }>>`
      SELECT id, status::text AS status FROM customers WHERE id = ${BigInt(customerId)} FOR SHARE
    `;
    const customer = rows[0];
    if (!customer) {
      throw new BizException(ERR.CUSTOMER.NOT_FOUND, '客户不存在或已被删除，请重新选择');
    }
    return customer;
  }

  private assertCustomerEnabled(
    customer: { status: string },
    retained = false,
  ): void {
    if (customer.status === CUSTOMER_STATUS.DISABLED && !retained) {
      throw new BizException(ERR.CUSTOMER.DISABLED, '该客户已停用，请启用后再开单');
    }
  }

  private async lockOrder(
    tx: Tx,
    id: number,
  ): Promise<{
    status: string;
    orderNo: string;
    customerId: bigint | null;
    saleDate: Date;
    version: number;
  }> {
    const rows = await tx.$queryRaw<
      Array<{
        status: string;
        order_no: string;
        customer_id: bigint | null;
        sale_date: Date;
        version: number;
      }>
    >`
      SELECT status::text AS status, order_no, customer_id, sale_date, version
      FROM sales_orders WHERE id = ${BigInt(id)} FOR UPDATE
    `;
    if (rows.length === 0) throw new BizException(ERR.ORDER.NOT_EDITABLE, '销售单不存在或已被删除');
    const r = rows[0];
    return {
      status: r.status,
      orderNo: r.order_no,
      customerId: r.customer_id,
      saleDate: r.sale_date,
      version: r.version,
    };
  }

  private async buildLines(
    items: Array<{
      productId: number | null;
      name: string | null;
      unit: string | null;
      spec: string | null;
      qty: string;
      unitPrice: string;
      discountRate: number;
      taxRate: number;
      remark: string | null;
    }>,
    db: Pick<Prisma.TransactionClient, 'product'> = this.prisma,
  ): Promise<SaleOutboundLine[]> {
    const standard = items.filter((i) => i.productId != null);
    assertNoDuplicateProductIds(standard.map((i) => i.productId as number));
    const products = await db.product.findMany({
      where: { id: { in: standard.map((i) => BigInt(i.productId as number)) } },
      select: {
        id: true,
        name: true,
        salePrice: true,
        purchasePrice: true,
        spec: true,
        code: true,
        aliases: true,
        brand: { select: { name: true } },
        unit: { select: { name: true } },
      },
    });
    assertProductsPresent(
      standard.map((i) => i.productId as number),
      products.map((p) => p.id),
    );
    const byId = new Map(products.map((p) => [p.id, p]));
    return items.map((i) => {
      const amount = lineAmount(i.unitPrice, i.qty);
      const taxAmount = moneyText(taxOf(amount, i.taxRate));
      if (i.productId == null) {
        const name = (i.name ?? '').trim();
        if (name === '') throw new BizException(ERR.VALIDATION.FAILED, '自定义商品需填写名称');
        const unitName = (i.unit ?? '').trim() || null;
        const spec = (i.spec ?? '').trim() || null;
        return {
          productId: null,
          productName: name,
          unitName,
          spec,
          brandName: null,
          productCode: null,

          searchText: buildItemSearchText({ name, spec, unit: unitName }),
          listPrice: null,
          purchasePrice: null,
          qty: i.qty,
          unitPrice: i.unitPrice,
          discountRate: i.discountRate,
          taxRate: i.taxRate,
          amount: moneyText(amount),
          taxAmount,
          remark: i.remark,
        };
      }
      const p = byId.get(BigInt(i.productId));
      if (!p) throw new BizException(ERR.PRODUCT.NOT_FOUND, `商品 ${i.productId} 不存在`);

      return {
        productId: i.productId,
        productName: p.name,
        unitName: p.unit?.name ?? null,
        spec: p.spec,
        brandName: p.brand?.name ?? null,
        productCode: p.code,

        searchText: buildItemSearchText({
          name: p.name,
          code: p.code,
          spec: p.spec,
          brandName: p.brand?.name ?? null,
          aliases: splitAliasText(p.aliases),
          unit: p.unit?.name ?? null,
        }),
        listPrice: moneyText(p.salePrice),

        purchasePrice: p.purchasePrice != null ? moneyText(p.purchasePrice) : null,
        qty: i.qty,
        unitPrice: i.unitPrice,
        discountRate: i.discountRate,
        taxRate: i.taxRate,
        amount: moneyText(amount),
        taxAmount,
        remark: i.remark,
      };
    });
  }
}
