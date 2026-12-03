import { Prisma } from '../../../generated/prisma-client/client.js';
import {
  ERR,
  INVENTORY_BIZ_TYPES,
  LOG_MODULES,
  type ErrorCode,
  type LogAction,
  type Settlement,
} from '@butler/api-contracts';
import type { AuthUser } from '../../auth/auth.decorators.js';
import { InventoryService } from '../../inventory/stock/inventory.service.js';
import { OperationLogService } from '../../system/operation-log.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { assertNonNegativeMoney } from '../../../common/money/asserts.js';
import {
  cmpDecimal,
  isNegDecimal,
  roundMoney,
  subMoney,
  sumMoney,
  sumQuantity,
  type DecInput,
} from '@butler/money-kernel';
import { parseDate } from '../../../common/utils/date.js';
import {
  ORDER_VERSION_CONFLICT,
  isCompletedSalesOrder,
  saleItemCreateData,
  type PricedSaleLine,
} from '../sale-shared.js';
import { toDbId } from '../../../common/utils/wire-id.js';

export function applyOrderDiscount(grossInput: DecInput, discountInput: DecInput): {
  gross: string;
  discount: string;
  net: string;
} {
  const gross = assertNonNegativeMoney(roundMoney(grossInput), '折前金额');
  let discount = roundMoney(discountInput);
  if (isNegDecimal(discount)) discount = roundMoney('0');
  if (cmpDecimal(discount, gross) > 0) discount = gross;
  return {
    gross,
    discount,
    net: subMoney(gross, discount),
  };
}

export function computeSaleTotals(lines: PricedSaleLine[]): { gross: string; taxTotal: string } {
  return {
    gross: sumMoney([...lines.map((l) => l.lineAmount), ...lines.map((l) => l.taxAmount)]),
    taxTotal: sumMoney(lines.map((l) => l.taxAmount)),
  };
}

export const SALE_ORDER_NOT_FOUND = { code: ERR.ORDER.NOT_FOUND, message: '销售单不存在或已被删除' };

export type LockedSaleOrder = {
  status: string;
  orderNo: string;
  customerId: bigint | null;
  settlement: Settlement;
  totalAmount: string;
  discountAmount: string;
  version: number;
};

export async function lockSaleOrder(tx: Prisma.TransactionClient, id: string): Promise<LockedSaleOrder> {
  const rows = await tx.$queryRaw<
    Array<{
      status: string;
      order_no: string;
      customer_id: bigint | null;
      settlement: Settlement;
      total_amount: string;
      discount_amount: string;
      version: number;
    }>
  >`
    SELECT status::text AS status, order_no, customer_id, settlement::text AS settlement,
           total_amount::text AS total_amount, discount_amount::text AS discount_amount,
           version
    FROM sales_orders WHERE id = ${toDbId(id)} FOR UPDATE
  `;
  if (rows.length === 0) throw new BizException(SALE_ORDER_NOT_FOUND.code, SALE_ORDER_NOT_FOUND.message);
  const r = rows[0];
  return {
    status: r.status,
    orderNo: r.order_no,
    customerId: r.customer_id,
    settlement: r.settlement,
    totalAmount: r.total_amount,
    discountAmount: r.discount_amount,
    version: r.version,
  };
}

export async function lockEditableSaleOrder(
  tx: Prisma.TransactionClient,
  id: string,
  expectedVersion: number | undefined,
  opts: { code: ErrorCode; message: string },
): Promise<LockedSaleOrder> {
  const locked = await lockSaleOrder(tx, id);
  if (!isCompletedSalesOrder(locked.status)) throw new BizException(opts.code, opts.message);
  if (expectedVersion !== undefined && locked.version !== expectedVersion) {
    throw new BizException(ORDER_VERSION_CONFLICT.code, ORDER_VERSION_CONFLICT.message, {
      currentVersion: locked.version,
      expectedVersion,
    });
  }
  return locked;
}

export function calculateSaleOrderTotals(lines: PricedSaleLine[], discountAmount: string) {
  const { gross, taxTotal } = computeSaleTotals(lines);
  const { discount, net } = applyOrderDiscount(gross, discountAmount);
  return { gross, taxTotal, discount, net, totalAmount: net };
}

export function sumSaleQty(items: Array<{ qty: string | Prisma.Decimal }>): string {
  return sumQuantity(items.map((item) => item.qty));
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
  operator: AuthUser,
  tx: Prisma.TransactionClient,
  action: LogAction,
  targetId: bigint,
  targetDesc: string,
  detail: Record<string, unknown>,
): Promise<void> {
  await opLog.log({
    userId: operator.id,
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
  settlement: Settlement;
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
