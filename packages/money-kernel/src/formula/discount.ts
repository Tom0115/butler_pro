import { MIN_DISCOUNT_RATE } from '../constants.js';
import { Money } from '../types.js';
import type { Rate } from '../types.js';
import { MoneyError } from '../errors.js';
import { round2 } from '../rounding.js';
import { mul } from '../arithmetic.js';

export function applyDiscountRate(unitPrice: Money, rate: Rate): Money {
  const percent = rate.toRatio().times(100);
  if (percent.lt(MIN_DISCOUNT_RATE)) {
    throw new MoneyError(
      'RATE_OUT_OF_RANGE',
      'INPUT',
      '折扣率须在 ' + MIN_DISCOUNT_RATE + '–100 之间: ' + percent.toFixed(2),
    );
  }
  return Money.from(round2(mul(unitPrice.toDecimal(), rate.toRatio())));
}

export function applyOrderDiscount(
  gross: Money,
  discountAmount: Money,
): { gross: Money; discount: Money; net: Money } {
  if (gross.toDecimal().isNegative()) {
    throw new MoneyError('NEGATIVE_NOT_ALLOWED', 'DOMAIN', '折前金额不能为负: ' + gross.toWire());
  }
  let applied = discountAmount;
  if (applied.toDecimal().isNegative()) applied = Money.zero();
  if (applied.compare(gross) > 0) applied = gross;
  return { gross, discount: applied, net: gross.minus(applied) };
}
