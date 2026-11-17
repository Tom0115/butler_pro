
import { add, moneyText, qtyText } from '../../../common/utils/money.js';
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
    catalogUnitPrice: l.catalogUnitPrice ?? null,
    catalogPurchasePrice: l.catalogPurchasePrice ?? null,
    preDiscountUnitPrice: l.preDiscountUnitPrice,
    qty: qtyText(l.qty),
    finalUnitPrice: moneyText(l.finalUnitPrice),
    discountRate: l.discountRate.toFixed(2),
    taxRate: l.taxRate.toFixed(2),
    lineAmount: l.lineAmount,
    taxAmount: l.taxAmount,
    remark: l.remark,
  };
}

export function computeSaleTotals(lines: PricedSaleLine[]): { gross: string; taxTotal: string } {
  return {
    gross: moneyText(add(...lines.map((l) => add(l.lineAmount, l.taxAmount)))),
    taxTotal: moneyText(add(...lines.map((l) => l.taxAmount))),
  };
}