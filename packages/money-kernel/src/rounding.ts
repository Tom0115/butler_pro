import type { Decimal } from 'decimal.js';
import { COST_SCALE, MAX_COST, MAX_MONEY, MONEY_SCALE, ROUNDING, type MoneyScale } from './constants.js';
import { dec, MoneyDecimal, type DecInput } from './decimal.js';
import { MoneyError } from './errors.js';

const MAX_BY_SCALE: Record<MoneyScale, string> = { 2: MAX_MONEY, 4: MAX_COST };

function norm(value: Decimal): Decimal {
  return value.isZero() ? new MoneyDecimal(0) : value;
}

export function guardMagnitude(value: Decimal, scale: MoneyScale): Decimal {
  const v = norm(value);
  if (v.abs().gt(new MoneyDecimal(MAX_BY_SCALE[scale]))) {
    throw new MoneyError('OUT_OF_RANGE', 'INPUT', '金额超出允许范围: ' + v.toFixed(), {
      scale,
    });
  }
  return v;
}

export function assertScaleWithin(value: Decimal, scale: MoneyScale): Decimal {
  const v = norm(value);
  if (v.decimalPlaces() > scale) {
    throw new MoneyError(
      'SCALE_EXCEEDED',
      'INPUT',
      '小数位过多（最多 ' + scale + ' 位，实际 ' + v.decimalPlaces() + ' 位）: ' + v.toFixed(),
      { scale },
    );
  }
  return v;
}

export function quantize(value: DecInput, scale: MoneyScale): Decimal {
  const rounded = dec(value).toDecimalPlaces(scale, ROUNDING);
  return guardMagnitude(rounded, scale);
}

export function round2(value: DecInput): Decimal {
  return quantize(value, MONEY_SCALE);
}

export function round4(value: DecInput): Decimal {
  return quantize(value, COST_SCALE);
}

export function moneyText(value: DecInput): string {
  return quantize(value, MONEY_SCALE).toFixed(MONEY_SCALE);
}

export function costText(value: DecInput): string {
  return quantize(value, COST_SCALE).toFixed(COST_SCALE);
}

export function moneyTextStrict(value: DecInput): string {
  const v = assertScaleWithin(dec(value), MONEY_SCALE);
  return guardMagnitude(v, MONEY_SCALE).toFixed(MONEY_SCALE);
}

export function costTextStrict(value: DecInput): string {
  const v = assertScaleWithin(dec(value), COST_SCALE);
  return guardMagnitude(v, COST_SCALE).toFixed(COST_SCALE);
}
