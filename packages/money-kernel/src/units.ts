import type { Decimal } from 'decimal.js';
import { dec, normZero, ROUNDING, MoneyDecimal, type DecInput } from './decimal.js';
import { MoneyError } from './errors.js';

const SCALE = 2;
const MONEY_MAX = '9999999999.99';
const QUANTITY_MAX = '9999999999.99';

function toScale(value: DecInput): Decimal {
  const d = dec(value);
  if (d.decimalPlaces() > SCALE) {
    throw new MoneyError(
      'SCALE_EXCEEDED',
      '小数位过多（最多 ' + SCALE + ' 位，实际 ' + d.decimalPlaces() + ' 位）: ' + d.toFixed(),
      { scale: SCALE },
    );
  }
  return d;
}

function guardMax(value: Decimal, max: string, label: string): Decimal {
  const v = normZero(value);
  if (v.abs().gt(max)) {
    throw new MoneyError('OUT_OF_RANGE', label + '超出允许范围: ' + v.toFixed(), { max });
  }
  return v;
}

function text2(value: Decimal): string {
  return value.toFixed(SCALE);
}

export function exactMoney(value: DecInput): string {
  return text2(guardMax(toScale(value), MONEY_MAX, '金额'));
}

export function roundMoney(value: DecInput): string {
  const rounded = normZero(dec(value).toDecimalPlaces(SCALE, ROUNDING));
  return text2(guardMax(rounded, MONEY_MAX, '金额'));
}

export function exactQuantity(value: DecInput): string {
  return text2(guardMax(toScale(value), QUANTITY_MAX, '数量'));
}

export function roundQuantity(value: DecInput): string {
  const rounded = normZero(dec(value).toDecimalPlaces(SCALE, ROUNDING));
  return text2(guardMax(rounded, QUANTITY_MAX, '数量'));
}

export function sumMoney(values: readonly DecInput[]): string {
  const total = values.reduce<Decimal>((acc, v) => acc.plus(dec(exactMoney(v))), new MoneyDecimal(0));
  return text2(guardMax(total, MONEY_MAX, '金额'));
}

export function sumQuantity(values: readonly DecInput[]): string {
  const total = values.reduce<Decimal>((acc, v) => acc.plus(dec(exactQuantity(v))), new MoneyDecimal(0));
  return text2(guardMax(total, QUANTITY_MAX, '数量'));
}

export function subMoney(a: DecInput, b: DecInput): string {
  return roundMoney(dec(a).minus(dec(b)));
}

export function cmpMoney(a: DecInput, b: DecInput): -1 | 0 | 1 {
  return dec(a).cmp(dec(b)) as -1 | 0 | 1;
}

export function isNegMoney(value: DecInput): boolean {
  return dec(value).isNegative();
}

export function rateText(value: DecInput): string {
  const v = normZero(toScale(value));
  if (v.isNegative() || v.gt(100)) {
    throw new MoneyError('RATE_OUT_OF_RANGE', '率须在 0–100 之间: ' + v.toFixed(), { rate: v.toFixed() });
  }
  return text2(v);
}
