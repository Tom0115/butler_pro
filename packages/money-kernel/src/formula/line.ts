import { Money } from '../types.js';
import type { Quantity } from '../types.js';
import { round2 } from '../rounding.js';
import { mul } from '../arithmetic.js';

export function lineAmount(discountedUnitPrice: Money, quantity: Quantity): Money {
  return Money.from(round2(mul(discountedUnitPrice.toDecimal(), quantity.toDecimal())));
}
