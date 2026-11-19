import { Money } from '../types.js';
import type { Quantity, Rate } from '../types.js';
import { mul } from '../arithmetic.js';
import { dec, type DecInput } from '../decimal.js';
import { applyDiscountRate } from './discount.js';

// 行金额（底层）：入参必须是已折后的单价
export function lineAmount(discountedUnitPrice: Money, quantity: Quantity): Money {
  return Money.round(mul(discountedUnitPrice.toDecimal(), quantity.toDecimal()));
}

export function lineAmountRaw(unitPrice: DecInput, quantity: DecInput): Money {
  return Money.round(mul(dec(unitPrice), dec(quantity)));
}

// 行金额（组合）：先折扣再乘，杜绝"忘记先折扣"的误用
export function lineAmountFromPrice(unitPrice: Money, rate: Rate, quantity: Quantity): Money {
  return lineAmount(applyDiscountRate(unitPrice, rate), quantity);
}
