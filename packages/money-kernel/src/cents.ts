import type { Decimal } from 'decimal.js';
import { MONEY_SCALE } from './constants.js';
import { MoneyDecimal, type DecInput } from './decimal.js';
import { MoneyError } from './errors.js';
import { quantize } from './rounding.js';

export function toCents(value: DecInput): number {
  const centsValue = quantize(value, MONEY_SCALE).times(100);
  const n = centsValue.toNumber();
  if (!centsValue.isInteger() || !Number.isSafeInteger(n)) {
    throw new MoneyError('OUT_OF_RANGE', 'INPUT', '金额超出可安全换算范围: ' + describeValue(value));
  }
  return n;
}

export function fromCents(centsValue: number): Decimal {
  if (!Number.isSafeInteger(centsValue)) {
    throw new MoneyError('OUT_OF_RANGE', 'INPUT', '非法分值: ' + String(centsValue));
  }
  return new MoneyDecimal(centsValue).div(100).toDecimalPlaces(MONEY_SCALE);
}

function describeValue(value: DecInput): string {
  return typeof value === 'string' ? value : value.toString();
}
