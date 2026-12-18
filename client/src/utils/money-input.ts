import { MoneyDecimal } from '@butler/money-kernel';
import type { Decimal } from 'decimal.js';

const CANONICAL_BOUND_PATTERN = /^-?\d+(\.\d+)?$/;

export function sanitizeMoneyInput(input: string): string {
  let s = input.replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0));
  s = s.replaceAll('．', '.').replaceAll('－', '-');
  s = s.replace(/[^0-9.-]/g, '');
  const dot = s.indexOf('.');
  if (dot !== -1) s = s.slice(0, dot + 1) + s.slice(dot + 1).replace(/\./g, '');
  const neg = s.startsWith('-');
  s = s.replace(/-/g, '');
  return (neg ? '-' : '') + s;
}

export interface MoneyBlurOptions {
  precision: number;
  min?: string;
  max?: string;
  minimalDecimal?: boolean;
}

export function normalizeMoneyBlurValue(raw: string, opts: MoneyBlurOptions): string | null {
  if (raw === '') return null;
  const s = sanitizeMoneyInput(raw);
  if (!/\d/.test(s)) return '';
  const precision = Number.isInteger(opts.precision) && opts.precision >= 0 ? opts.precision : 2;
  const v = new MoneyDecimal(s).toDecimalPlaces(precision, MoneyDecimal.ROUND_HALF_UP);
  const minD = parseBound(opts.min, precision);
  const maxD = parseBound(opts.max, precision);
  const clamped = minD && v.lt(minD) ? minD : maxD && v.gt(maxD) ? maxD : v;
  const fixed = clamped.toFixed(precision);
  const text =
    opts.minimalDecimal && fixed.includes('.') ? fixed.replace(/0+$/, '').replace(/\.$/, '') : fixed;
  return text === raw ? null : text;
}

function parseBound(bound: string | undefined, precision: number): Decimal | null {
  if (bound == null || !CANONICAL_BOUND_PATTERN.test(bound)) return null;
  return new MoneyDecimal(bound).toDecimalPlaces(precision, MoneyDecimal.ROUND_HALF_UP);
}
