import { Decimal } from 'decimal.js';
import { DECIMAL_PRECISION, ROUNDING } from './constants.js';
import { MoneyError } from './errors.js';

const DECIMAL_TEXT = /^-?\d+(\.\d+)?$/;

export const MoneyDecimal = Decimal.clone({ precision: DECIMAL_PRECISION, rounding: ROUNDING });

export type DecInput = string | Decimal;

export function isDecimalInstance(value: unknown): value is Decimal {
  return Decimal.isDecimal(value);
}

export function isDecimalText(value: string): boolean {
  return typeof value === 'string' && DECIMAL_TEXT.test(value);
}

export function describe(value: unknown): string {
  if (Decimal.isDecimal(value)) {
    const d = value as Decimal;
    try {
      return 'Decimal(' + d.toString() + ')';
    } catch {
      return 'Decimal(<unprintable>)';
    }
  }
  if (value === null) return 'null';
  if (value === undefined) return 'undefined';
  return typeof value === 'object' ? Object.prototype.toString.call(value) : String(value);
}

export function dec(value: DecInput): Decimal {
  if (Decimal.isDecimal(value)) {
    const d = value as Decimal;
    if ((d.constructor as unknown) === MoneyDecimal) return d;
    return new MoneyDecimal(d.toString());
  }
  if (typeof value === 'string') {
    if (!DECIMAL_TEXT.test(value)) {
      throw new MoneyError('INVALID_AMOUNT', 'INPUT', '非法金额: ' + value);
    }
    return new MoneyDecimal(value);
  }
  throw new MoneyError('INVALID_AMOUNT', 'INPUT', '非法金额入参（禁止 number）: ' + describe(value));
}
