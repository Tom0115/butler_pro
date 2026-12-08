import { SALE_ITEM_KIND } from '@butler/api-contracts';
import { splitOrderDiscount, sumMoney, sumQuantity } from '@butler/money-kernel';
import { Prisma } from '../../generated/prisma-client/client.js';
import type { FinalizedSaleLine } from './sale-line.js';

export function computeSaleTotals(lines: readonly FinalizedSaleLine[]): { gross: string; taxTotal: string } {
  return {
    gross: sumMoney([...lines.map((l) => l.lineAmount), ...lines.map((l) => l.taxAmount)]),
    taxTotal: sumMoney(lines.map((l) => l.taxAmount)),
  };
}

export function calculateSaleOrderTotals(lines: readonly FinalizedSaleLine[], discountAmount: string) {
  const { gross, taxTotal } = computeSaleTotals(lines);
  const { discount, net } = splitOrderDiscount(gross, discountAmount);
  return { gross, taxTotal, discount, net, totalAmount: net };
}

export function calculateSaleReturnAmount(lines: readonly FinalizedSaleLine[]): string {
  return sumMoney([...lines.map((line) => line.lineAmount), ...lines.map((line) => line.taxAmount)]);
}

export function mergeQtyByProduct(lines: readonly FinalizedSaleLine[]): Map<bigint, string> {
  const m = new Map<bigint, string[]>();
  for (const line of lines) {
    if (line.kind !== SALE_ITEM_KIND.STANDARD) continue;
    const list = m.get(line.productId);
    if (list) list.push(line.qty);
    else m.set(line.productId, [line.qty]);
  }
  return new Map([...m.entries()].map(([productId, qtys]) => [productId, sumQuantity(qtys)]));
}

export function sumQty(items: Array<{ qty: string | Prisma.Decimal }>): string {
  return sumQuantity(items.map((item) => item.qty));
}
