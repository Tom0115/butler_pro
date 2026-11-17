import { Prisma } from '../../../generated/prisma-client/client.js';
import { ERR, INVENTORY_BIZ_TYPES, LOG_MODULES, type ErrorCode, type LogAction } from '@butler/api-contracts';
import type { JwtUserPayload } from '../../auth/auth.decorators.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { InventoryService } from '../../inventory/stock/inventory.service.js';
import { OperationLogService } from '../../system/operation-log.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { runWithConcurrencyRetry } from '../../../common/db/tx-retry.js';
import { applyStatementBudget, businessTxOptions } from '../../../common/db/statement-budget.js';
import { lockProductsForEdit } from '../../../common/db/lock-products.js';
import { parseDate } from '../../../common/utils/date.js';
import { add, qtyText } from '../../../common/utils/money.js';
import { computeSaleTotals, saleItemCreateData } from '../rules/sale-items.js';
import { applyOrderDiscount } from '../rules/sale-discount.rules.js';
import { isCompletedSalesOrder } from './sale-status.js';
import { PRODUCT_DELETED_ON_WRITE } from '../../../common/utils/product-assert.js';
import type { PricedSaleLine } from './sale-line-builder.js';

export type LockedSaleOrder = {
  status: string;
  orderNo: string;
  customerId: bigint | null;
  settlement: 'cash' | 'credit';
  totalAmount: string;
  discountAmount: string;
  invoiceType: string;
  version: number;
};

export function withSaleWriteTx<T>(
  prisma: PrismaService,
  work: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  return runWithConcurrencyRetry(() =>
    prisma.$transaction(async (tx) => {
      await applyStatementBudget(tx);
      return work(tx);
    }, businessTxOptions()),
  );
}

export async function lockSaleOrder(tx: Prisma.TransactionClient, id: number): Promise<LockedSaleOrder> {
  const rows = await tx.$queryRaw<
    Array<{
      status: string;
      order_no: string;
      customer_id: bigint | null;
      settlement: 'cash' | 'credit';
      total_amount: string;
      discount_amount: string;
      invoice_type: string;
      version: number;
    }>
  >`
    SELECT status::text AS status, order_no, customer_id, settlement::text AS settlement,
           total_amount::text AS total_amount, discount_amount::text AS discount_amount,
           invoice_type::text AS invoice_type, version
    FROM sales_orders WHERE id = ${BigInt(id)} FOR UPDATE
  `;
  if (rows.length === 0) throw new BizException(ERR.ORDER.NOT_EDITABLE, '销售单不存在或已被删除');
  const r = rows[0];
  return {
    status: r.status,
    orderNo: r.order_no,
    customerId: r.customer_id,
    settlement: r.settlement,
    totalAmount: r.total_amount,
    discountAmount: r.discount_amount,
    invoiceType: r.invoice_type,
    version: r.version,
  };
}

export async function lockEditableSaleOrder(
  tx: Prisma.TransactionClient,
  id: number,
  expectedVersion: number | undefined,
  opts: { code: ErrorCode; message: string; versionMessage?: string },
): Promise<LockedSaleOrder> {
  const locked = await lockSaleOrder(tx, id);
  if (!isCompletedSalesOrder(locked.status)) throw new BizException(opts.code, opts.message);
  if (expectedVersion !== undefined && locked.version !== expectedVersion) {
    throw new BizException(opts.code, opts.versionMessage ?? '单据已被他人修改，请刷新后重试');
  }
  return locked;
}

export function collectProductIds(...groups: Array<ReadonlyArray<{ productId: number | bigint | null }>>): Set<bigint> {
  const ids = new Set<bigint>();
  for (const group of groups) for (const item of group) if (item.productId != null) ids.add(BigInt(item.productId));
  return ids;
}

export async function lockSaleProducts(tx: Prisma.TransactionClient, ids: Set<bigint>): Promise<void> {
  await lockProductsForEdit(tx, ids);
}

export function calculateSaleOrderTotals(lines: PricedSaleLine[], discountAmount: string) {
  const { gross, taxTotal } = computeSaleTotals(lines);
  const { discount, net } = applyOrderDiscount(gross, discountAmount);
  return { gross, taxTotal, discount, net, totalAmount: net };
}

export function sumSaleQty(items: Array<{ qty: string | Prisma.Decimal }>): string {
  return qtyText(add('0', ...items.map((item) => item.qty)));
}

export async function reverseSaleStock(
  tx: Prisma.TransactionClient,
  inventory: InventoryService,
  orderId: bigint,
  items: Array<{ productId: bigint | null; qty: string | Prisma.Decimal }>,
  operatorId: bigint,
  remark: string,
): Promise<void> {
  for (const item of items) {
    if (item.productId == null) continue;
    await inventory.changeStock(tx, {
      productId: item.productId,
      changeQty: item.qty,
      bizType: INVENTORY_BIZ_TYPES.REVERSE_SALE,
      bizId: orderId,
      operatorId,
      remark,
    });
  }
}

export async function logSaleAction(
  opLog: OperationLogService,
  operator: JwtUserPayload,
  tx: Prisma.TransactionClient,
  action: LogAction,
  targetId: bigint,
  targetDesc: string,
  detail: Record<string, unknown>,
): Promise<void> {
  await opLog.log({
    userId: BigInt(operator.sub),
    username: operator.username,
    module: LOG_MODULES.SALE,
    action,
    targetId,
    targetDesc,
    detail,
  }, { tx });
}

export function saleOrderCommonData(input: {
  customerId: bigint | null;
  settlement: 'cash' | 'credit';
  totalAmount: string;
  taxTotal: string;
  discountAmount: string;
  saleDate: string;
  remark: string | null | undefined;
  lines: PricedSaleLine[];
}) {
  return {
    customerId: input.customerId,
    settlement: input.settlement,
    totalAmount: input.totalAmount,
    taxTotal: input.taxTotal,
    discountAmount: input.discountAmount,
    saleDate: parseDate(input.saleDate),
    remark: input.remark,
    items: { create: input.lines.map(saleItemCreateData) },
  };
}

export function saleOrderFkGuard(context: string, notFound?: { code: ErrorCode; message: string }) {
  return {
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
    context,
    notFound,
  };
}