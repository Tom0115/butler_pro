
import { exactMoney, exactQuantity, sumMoney } from '@butler/money-kernel';
import type { PricedSaleLine } from '../order/sale-line-builder.js';
import { toDbId } from '../../../common/utils/wire-id.js';

export function saleItemCreateData(l: PricedSaleLine) {
  return {
    productId: l.productId != null ? toDbId(l.productId) : null,
    productName: l.productName ?? null,
    unitName: l.unitName ?? null,
    spec: l.spec ?? null,
    brandName: l.brandName ?? null,
    productCode: l.productCode ?? null,
    searchText: l.searchText ?? null,
    preDiscountUnitPrice: l.preDiscountUnitPrice,
    qty: exactQuantity(l.qty),
    finalUnitPrice: exactMoney(l.finalUnitPrice),
    discountRate: l.discountRate,
    taxRate: l.taxRate,
    lineAmount: l.lineAmount,
    taxAmount: l.taxAmount,
    remark: l.remark,
  };
}

export function computeSaleTotals(lines: PricedSaleLine[]): { gross: string; taxTotal: string } {
  return {
    gross: sumMoney([...lines.map((l) => l.lineAmount), ...lines.map((l) => l.taxAmount)]),
    taxTotal: sumMoney(lines.map((l) => l.taxAmount)),
  };
}