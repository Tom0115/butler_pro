import { MIN_DISCOUNT_RATIO } from '../constants.js';
import { Money } from '../types.js';
import type { Rate } from '../types.js';
import { MoneyError } from '../errors.js';
import { mul } from '../arithmetic.js';

// 行级折扣：折扣价 = round2(单价 × 折扣率)，折扣率百分比语义（100 = 无折扣）
export function applyDiscountRate(unitPrice: Money, rate: Rate): Money {
  if (rate.toRatio().lt(MIN_DISCOUNT_RATIO)) {
    throw new MoneyError('RATE_OUT_OF_RANGE', '折扣率须在 0.01%–100% 之间: ' + rate.toWire());
  }
  return Money.round(mul(unitPrice.toDecimal(), rate.toRatio()));
}

// 整单优惠：优惠额钳制到 [0, 折前价税合计]；负优惠视为非法输入
export function applyOrderDiscount(
  gross: Money,
  discountAmount: Money,
): { gross: Money; discount: Money; net: Money } {
  if (gross.isNegative()) {
    throw new MoneyError('NEGATIVE_NOT_ALLOWED', '折前金额不能为负: ' + gross.toWire());
  }
  if (discountAmount.isNegative()) {
    throw new MoneyError('NEGATIVE_NOT_ALLOWED', '优惠金额不能为负: ' + discountAmount.toWire());
  }
  const applied = discountAmount.compare(gross) > 0 ? gross : discountAmount;
  return { gross, discount: applied, net: gross.minus(applied) };
}
