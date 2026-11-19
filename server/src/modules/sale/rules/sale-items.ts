
import { moneyWire, quantityWire, sumMoney } from '../../../common/money/index.js';
import type { PricedSaleLine } from '../order/sale-line-builder.js';

export function saleItemCreateData(l: PricedSaleLine) {
  return {
    productId: l.productId != null ? BigInt(l.productId) : null,
    productName: l.productName ?? null,
    unitName: l.unitName ?? null,
    spec: l.spec ?? null,
    brandName: l.brandName ?? null,
    productCode: l.productCode ?? null,
    searchText: l.searchText ?? null,
    preDiscountUnitPrice: l.preDiscountUnitPrice,
    qty: quantityWire(l.qty),
    finalUnitPrice: moneyWire(l.finalUnitPrice),
    discountRate: l.discountRate.toFixed(2),
    taxRate: l.taxRate.toFixed(2),
    lineAmount: l.lineAmount,
    taxAmount: l.taxAmount,
    remark: l.remark,
  };
}

export function computeSaleTotals(lines: PricedSaleLine[]): { gross: string; taxTotal: string } {
  return {
    gross: sumMoney([...lines.map((l) => l.lineAmount), ...lines.map((l) => l.taxAmount)]).toWire(),
    taxTotal: sumMoney(lines.map((l) => l.taxAmount)).toWire(),
  };
}