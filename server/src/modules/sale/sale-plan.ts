import { SALE_ITEM_KIND, SALES_ORDER_STATUS } from '@butler/api-contracts';
import {
  cmpDecimal,
  isNegDecimal,
  roundMoney,
  subMoney,
  sumMoney,
  sumQuantity,
  type DecInput,
} from '@butler/money-kernel';
import { Prisma } from '../../generated/prisma-client/client.js';
import { exactNonNegativeMoney } from '../../common/money/values.js';
import type { PricedSaleLine } from './sale-line.js';

export function isCompletedSalesOrder(status: string): boolean {
  return status === SALES_ORDER_STATUS.COMPLETED;
}

export function applyOrderDiscount(grossInput: DecInput, discountInput: DecInput): {
  gross: string;
  discount: string;
  net: string;
} {
  const gross = exactNonNegativeMoney(roundMoney(grossInput), '折前金额');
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

export function calculateSaleOrderTotals(lines: PricedSaleLine[], discountAmount: string) {
  const { gross, taxTotal } = computeSaleTotals(lines);
  const { discount, net } = applyOrderDiscount(gross, discountAmount);
  return { gross, taxTotal, discount, net, totalAmount: net };
}

export function calculateSaleReturnAmount(lines: readonly PricedSaleLine[]): string {
  return sumMoney([...lines.map((line) => line.lineAmount), ...lines.map((line) => line.taxAmount)]);
}

export function mergeQtyByProduct(lines: readonly PricedSaleLine[]): Map<bigint, string> {
  const m = new Map<bigint, string[]>();
  for (const line of lines) {
    if (line.kind !== SALE_ITEM_KIND.STANDARD) continue;
    const list = m.get(line.productId);
    if (list) list.push(line.qty);
    else m.set(line.productId, [line.qty]);
  }
  return new Map([...m.entries()].map(([productId, qtys]) => [productId, sumQuantity(qtys)]));
}

export function sumSaleQty(items: Array<{ qty: string | Prisma.Decimal }>): string {
  return sumQuantity(items.map((item) => item.qty));
}

export function sumReturnQty(items: Array<{ qty: string | Prisma.Decimal }>): string {
  return sumQuantity(items.map((item) => item.qty));
}
