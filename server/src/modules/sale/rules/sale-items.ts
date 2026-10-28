// 销售明细行纯计算（2026-10-24 从 sale.service 拆出）：
// itemCreateData 合一 create/update 两处逐字重复的明细落库映射；
// computeSaleTotals 是单头合计（价税口径）。
import { add, moneyText, qtyText } from '../../../common/utils/money.js';
import type { SaleOutboundLine } from '../order/sale-outbound.service.js';

// 明细行 → sales_orders.items.create 的落库形状（create/update 共用，原两处 17 行重复映射）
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
    qty: qtyText(l.qty),
    unitPrice: moneyText(l.unitPrice),
    discountRate: l.discountRate.toFixed(2),
    taxRate: l.taxRate.toFixed(2),
    amount: l.amount,
    taxAmount: l.taxAmount,
    remark: l.remark,
  };
}

/** 单头合计（价税口径，2026-09-26）：折前价税合计 = Σ行(金额 + 税额)（两位精确加法）；
 *  应收 = 折前价税合计 − 整单优惠；taxTotal = Σ行税额快照（表头冗余，可由明细重算校验） */
export function computeSaleTotals(lines: SaleOutboundLine[]): { gross: string; taxTotal: string } {
  return {
    gross: moneyText(add(...lines.map((l) => add(l.amount, l.taxAmount)))),
    taxTotal: moneyText(add(...lines.map((l) => l.taxAmount))),
  };
}
