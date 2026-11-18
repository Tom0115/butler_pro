import { Money } from '../types.js';
import type { Quantity } from '../types.js';
import { mul } from '../arithmetic.js';
import { rawOf } from '../internal/amount-registry.js';

export function lineAmount(discountedUnitPrice: Money, quantity: Quantity): Money {
  return Money.round(mul(rawOf(discountedUnitPrice), rawOf(quantity)));
}
