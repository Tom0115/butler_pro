import { cmpMoney, discountPriceText, discountRateOf } from '@/utils/money';

// 交易明细行价格三段计算器（2026-10-10 自销售/退货两处合并）：单价 × 折扣率 = 折后单价
// 的联动算式单源——销售与退货行模型共同实现 TradePriceFields 形状，联动只消费这三个
// 字段，两边各自的 onBaseChange/onUnitPriceChange 均委托至此，改算式只动本文件。

/** 交易行价格三段字段（销售/退货行模型的公共形状） */
export interface TradePriceFields {
  /** 单价（录入的销售价） */
  listPrice?: string | null;
  /** 折扣率（默认 100 = 无折扣） */
  discountRate: number;
  /** 折后单价（= 单价 × 折扣率，最终成交/退回口径） */
  unitPrice: string | null;
}

/** 折扣率归一：原始输入钳进 [0.01, 100]；非法按无折扣 100 */
export function normRate(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(100, Math.max(0.01, n)) : 100;
}

/** 单价/折扣率改动 → 折后单价重算（单价 0 = 赠品行，折后同样落 canonical '0.00'） */
export function recalcDiscountedPrice(line: TradePriceFields): void {
  const listPrice = line.listPrice || '0';
  line.unitPrice =
    cmpMoney(listPrice, '0') > 0
      ? discountPriceText(listPrice, normRate(line.discountRate))
      : '0.00';
}

/** 折后单价直改 → 反推折扣率（单价 0/空按无折扣 100） */
export function deriveRateFromUnitPrice(line: TradePriceFields): void {
  const listPrice = line.listPrice || '0';
  line.discountRate =
    line.unitPrice != null && cmpMoney(listPrice, '0') > 0
      ? discountRateOf(listPrice, line.unitPrice)
      : 100;
}
