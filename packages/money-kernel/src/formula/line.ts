import { Money } from '../types.js';
import type { Quantity } from '../types.js';
import { mul } from '../arithmetic.js';
import { dec, type DecInput } from '../decimal.js';

// 行金额（底层）：入参必须是已折后的单价
export function lineAmount(discountedUnitPrice: Money, quantity: Quantity): Money {
  return Money.round(mul(discountedUnitPrice.toDecimal(), quantity.toDecimal()));
}

export function lineAmountRaw(unitPrice: DecInput, quantity: DecInput): Money {
  return Money.round(mul(dec(unitPrice), dec(quantity)));
}
