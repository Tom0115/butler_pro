import type { Decimal } from 'decimal.js';
import { dec, describe, MoneyDecimal, type DecInput } from './decimal.js';
import { quantize } from './numeric.js';
import { textOf } from './text.js';
import { MONEY_SPEC } from './constants.js';

export { dec, describe, MoneyDecimal, type DecInput, quantize, textOf, MONEY_SPEC };

export function round2(value: DecInput): Decimal {
  return quantize(value, MONEY_SPEC);
}
