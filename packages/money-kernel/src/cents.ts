import type { Decimal } from 'decimal.js';
import { MONEY_SPEC } from './constants.js';
import { MoneyDecimal, type DecInput } from './decimal.js';
import { MoneyError } from './errors.js';
import { quantize } from './rounding.js';

// 金额 -> 整数分
export function toCents(value: DecInput): number {
  const centsValue = quantize(value, MONEY_SPEC).times(100);
  const n = centsValue.toNumber();
  // isInteger：是否为正数 | isSafeInteger：是否为安全整数（在 ±2^53-1 范围内）
  if (!centsValue.isInteger() || !Number.isSafeInteger(n)) {
    throw new MoneyError(
      'OUT_OF_RANGE',
      'INPUT',
      '金额超出可安全换算范围: ' + describeValue(value),
    );
  }
  return n;
}

// 整数分 -> 金额
export function fromCents(centsValue: number): Decimal {
  if (!Number.isSafeInteger(centsValue)) {
    throw new MoneyError('OUT_OF_RANGE', 'INPUT', '非法分值: ' + String(centsValue));
  }
  return new MoneyDecimal(centsValue).div(100).toDecimalPlaces(MONEY_SPEC.scale);
}

function describeValue(value: DecInput): string {
  return typeof value === 'string' ? value : value.toString();
}
