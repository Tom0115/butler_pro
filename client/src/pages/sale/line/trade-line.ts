import {
  DISCOUNT_RATE_DEFAULT_TEXT,
  DISCOUNT_RATE_MAX_TEXT,
  DISCOUNT_RATE_MIN_TEXT,
  RATE_MAX_TEXT,
  RATE_MIN_TEXT,
  SALE_ITEM_KIND,
  TAX_RATE_DEFAULT_TEXT,
  type SaleItemInput,
} from '@butler/api-contracts';
import { MoneyDecimal, cmpMoney, discountPriceText, discountRateOf } from '@/utils/money';

// 交易明细行价格三段计算器（2026-10-10 自销售/退货两处合并）：单价 × 折扣率 = 折后单价
// 的联动算式单源——销售与退货行模型共同实现 TradePriceFields 形状，联动只消费这三个
// 字段，两边各自的 onBaseChange/onUnitPriceChange 均委托至此，改算式只动本文件。
// 率全程 canonical 两位文本（全字符串口径），归一/钳制走 MoneyDecimal half-up，零 number。

/** 交易行价格三段字段（销售/退货行模型的公共形状） */
export interface TradePriceFields {
  /** 单价（录入的销售价） */
  listPrice?: string | null;
  /** 折扣率（canonical 文本，默认 100.00 = 无折扣） */
  discountRate: string;
  /** 折后单价（= 单价 × 折扣率，最终成交/退回口径） */
  unitPrice: string | null;
}

const RATE_INPUT = /^-?\d+(\.\d+)?$/;

/** 率归一：文本 → 两位 half-up → 钳制 [min, max]，非法回 fallback；出口恒 canonical 两位 */
function clampRateText(v: unknown, min: string, max: string, fallback: string): string {
  const t = typeof v === 'string' ? v.trim() : v == null ? '' : String(v);
  if (t === '' || !RATE_INPUT.test(t)) return fallback;
  const d = new MoneyDecimal(t).toDecimalPlaces(2, MoneyDecimal.ROUND_HALF_UP);
  if (d.lt(min)) return min;
  if (d.gt(max)) return max;
  return d.toFixed(2);
}

/** 折扣率归一：钳进 [0.01, 100]；非法按无折扣 100.00 */
export function normRate(v: unknown): string {
  return clampRateText(v, DISCOUNT_RATE_MIN_TEXT, DISCOUNT_RATE_MAX_TEXT, DISCOUNT_RATE_DEFAULT_TEXT);
}

/** 税率归一：钳进 [0, 100]；非法回默认 0.00（不加收） */
export function normTax(v: unknown): string {
  return clampRateText(v, RATE_MIN_TEXT, RATE_MAX_TEXT, TAX_RATE_DEFAULT_TEXT);
}

/** 单价/折扣率改动 → 折后单价重算（单价 0 = 赠品行，折后同样落 canonical '0.00'） */
export function recalcDiscountedPrice(line: TradePriceFields): void {
  const listPrice = line.listPrice || '0';
  line.unitPrice =
    cmpMoney(listPrice, '0') > 0
      ? discountPriceText(listPrice, normRate(line.discountRate))
      : '0.00';
}

export function deriveRateFromUnitPrice(line: TradePriceFields): void {
  const unitPrice = line.unitPrice;
  if (unitPrice == null) {
    line.discountRate = DISCOUNT_RATE_DEFAULT_TEXT;
    return;
  }
  const listPrice = line.listPrice || '0';
  if (cmpMoney(unitPrice, listPrice) > 0) {
    line.listPrice = unitPrice;
    line.discountRate = DISCOUNT_RATE_DEFAULT_TEXT;
    return;
  }
  line.discountRate =
    cmpMoney(listPrice, '0') > 0
      ? discountRateOf(listPrice, unitPrice)
      : DISCOUNT_RATE_DEFAULT_TEXT;
}

export interface SaleItemDraftLine extends TradePriceFields {
  productId?: string;
  name?: string;
  unit?: string | null;
  spec?: string | null;
  qty: string | null;
  taxRate: string;
  remark?: string | null;
}

export function toSaleItemInputs(lines: readonly SaleItemDraftLine[]): SaleItemInput[] {
  return lines.map((l): SaleItemInput => {
    const common = {
      qty: l.qty!,
      preDiscountUnitPrice: l.listPrice ?? l.unitPrice ?? '0',
      finalUnitPrice: l.unitPrice!,
      discountRate: normRate(l.discountRate),
      taxRate: normTax(l.taxRate),
      remark: l.remark?.trim() || null,
    };
    if (l.productId != null) {
      return { kind: SALE_ITEM_KIND.STANDARD, productId: l.productId, ...common };
    }
    return {
      kind: SALE_ITEM_KIND.CUSTOM,
      name: (l.name ?? '').trim(),
      unit: (l.unit ?? '').trim(),
      spec: l.spec?.trim() || null,
      ...common,
    };
  });
}
