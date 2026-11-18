import type { Decimal } from 'decimal.js';
import { MONEY_SCALE } from './constants.js';
import { dec, MoneyDecimal, type DecInput } from './decimal.js';
import { MoneyError } from './errors.js';
import { guardMagnitude } from './rounding.js';

export function add(...values: DecInput[]): Decimal {
  const total = values.reduce<Decimal>((acc, v) => acc.plus(dec(v)), new MoneyDecimal(0));
  return guardMagnitude(total, MONEY_SCALE);
}

export function sub(a: DecInput, b: DecInput): Decimal {
  return guardMagnitude(dec(a).minus(dec(b)), MONEY_SCALE);
}

export function neg(value: DecInput): Decimal {
  return guardMagnitude(dec(value).negated(), MONEY_SCALE);
}

export function abs(value: DecInput): Decimal {
  return guardMagnitude(dec(value).abs(), MONEY_SCALE);
}

export function mul(a: DecInput, b: DecInput): Decimal {
  return dec(a).times(dec(b));
}

export function div(a: DecInput, b: DecInput): Decimal {
  const divisor = dec(b);
  if (divisor.isZero()) throw new MoneyError('DIVISION_BY_ZERO', 'DOMAIN', '除数为 0');
  return dec(a).div(divisor);
}

export function cmp(a: DecInput, b: DecInput): number {
  return dec(a).comparedTo(dec(b));
}

export function isZero(value: DecInput): boolean {
  return dec(value).isZero();
}
