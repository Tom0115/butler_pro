
import { add, moneyText, qtyText } from '../../../common/utils/money.js';
import type { SaleOutboundLine } from '../order/sale-outbound.service.js';


export function saleItemCreateData(l: SaleOutboundLine) {
  return {
    productId: l.productId != null ? BigInt(l.productId) : null,
    productName: l.productName ?? null,
    unitName: l.unitName ?? null,
    spec: l.spec ?? null,
    brandName: l.brandName ?? null,
    productCode: l.productCode ?? null,
    searchText: l.searchText ?? null,
    listPrice: l.listPrice ?? null,
    purchasePrice: l.purchasePrice ?? null,
    qty: qtyText(l.qty),
    unitPrice: moneyText(l.unitPrice),
    discountRate: l.discountRate.toFixed(2),
    taxRate: l.taxRate.toFixed(2),
    amount: l.amount,
    taxAmount: l.taxAmount,
    remark: l.remark,
  };
}


export function computeSaleTotals(lines: SaleOutboundLine[]): { gross: string; taxTotal: string } {
  return {
    gross: moneyText(add(...lines.map((l) => add(l.amount, l.taxAmount)))),
    taxTotal: moneyText(add(...lines.map((l) => l.taxAmount))),
  };
}
