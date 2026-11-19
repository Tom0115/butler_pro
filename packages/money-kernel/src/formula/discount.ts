import { MIN_DISCOUNT_RATIO } from '../constants.js';
import { Money } from '../types.js';
import type { Rate } from '../types.js';
import { MoneyError } from '../errors.js';
import { mul } from '../arithmetic.js';
import { dec, type DecInput } from '../decimal.js';

// 行级折扣：折扣价 = round2(单价 × 折扣率)，折扣率百分比语义（100 = 无折扣）
export function applyDiscountRate(unitPrice: Money, rate: Rate): Money {
  if (rate.toRatio().lt(MIN_DISCOUNT_RATIO)) {
    throw new MoneyError('RATE_OUT_OF_RANGE', '折扣率须在 0.01%–100% 之间: ' + rate.toWire(), { rate: rate.toWire(), minRatio: MIN_DISCOUNT_RATIO });
  }
  return Money.round(mul(unitPrice.toDecimal(), rate.toRatio()));
}

export function applyDiscountRateRaw(unitPrice: DecInput, ratePercent: number): Money {
  const rate = dec(String(ratePercent));
  if (rate.lt(dec(MIN_DISCOUNT_RATIO).times(100)) || rate.gt(dec('100'))) {
    throw new MoneyError('RATE_OUT_OF_RANGE', '折扣率须在 0.01%–100% 之间: ' + String(ratePercent));
  }
  return Money.round(mul(dec(unitPrice), rate.div(100)));
}

// 整单优惠：要求 0 ≤ 优惠 ≤ 折前价税合计，越界报错（不做钳制）
// gross：原折前金额
// discount：实际生效的优惠金额
// net：折后净额（gross - discount）
export function applyOrderDiscount(
  gross: Money,
  discountAmount: Money,
): { gross: Money; discount: Money; net: Money } {
  // isNegative：是否为负
  if (gross.isNegative()) {
    throw new MoneyError('NEGATIVE_NOT_ALLOWED', '金额不能为负: ' + gross.toWire(), {
      gross: gross.toWire(),
    });
  }
  if (discountAmount.isNegative()) {
    throw new MoneyError(
      'NEGATIVE_NOT_ALLOWED',
      '优惠金额不能为负: ' + discountAmount.toWire(),
      { discount: discountAmount.toWire() },
    );
  }
  if (discountAmount.compare(gross) > 0) {
    throw new MoneyError(
      'OUT_OF_RANGE',
      '优惠金额不能超过上限: ' + discountAmount.toWire() + ' > ' + gross.toWire(),
      { discount: discountAmount.toWire(), gross: gross.toWire() },
    );
  }
  return { gross, discount: discountAmount, net: gross.minus(discountAmount) };
}
