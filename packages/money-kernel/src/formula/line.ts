import { Money } from '../types.js';
import type { Quantity } from '../types.js';
import { mul } from '../arithmetic.js';

export function lineAmount(discountedUnitPrice: Money, quantity: Quantity): Money {
  return Money.round(mul(discountedUnitPrice.toDecimal(), quantity.toDecimal()));
}
