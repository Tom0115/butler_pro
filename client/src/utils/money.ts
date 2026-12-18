import type { Decimal } from 'decimal.js';
import {
  DISCOUNT_RATE_DEFAULT_TEXT,
  DISCOUNT_RATE_MIN_TEXT,
  MONEY_MAX_TEXT,
  isMoneyError,
} from '@butler/api-contracts';
import {
  MoneyDecimal,
  dec as kernelDec,
  discountPrice,
  discountRateOf as kernelDiscountRateOf,
  exactRate,
  invoiceReference as kernelInvoiceReference,
  lineAmount,
  splitOrderDiscount as kernelSplitOrderDiscount,
  taxOf,
} from '@butler/money-kernel';

export type MoneyInput = Decimal | number | string | null | undefined;

export function invoiceReference(
  items: ReadonlyArray<{ amount: MoneyInput; taxAmount: MoneyInput; taxRate: string }>,
  discount: MoneyInput,
): { net: string; tax: string; gross: string; lines: Array<{ net: string; tax: string; gross: string }> } {
  return kernelInvoiceReference(
    items.map((item) => ({
      netAmount: nonNegativeText(item.amount),
      taxAmount: nonNegativeText(item.taxAmount),
      taxRate: canonicalRateText(item.taxRate),
    })),
    nonNegativeText(discount),
  );
}

export function splitOrderDiscountText(
  gross: MoneyInput,
  discount: MoneyInput,
): { gross: string; discount: string; net: string } {
  return kernelSplitOrderDiscount(nonNegativeText(gross), nonNegativeText(discount));
}

function nonNegativeText(v: MoneyInput): string {
  const text = moneyText(v);
  if (cmpMoney(text, '0') < 0) return '0.00';
  return cmpMoney(text, MONEY_MAX_TEXT) > 0 ? MONEY_MAX_TEXT : text;
}

function canonicalRateText(rate: string): string {
  try {
    return exactRate(rate);
  } catch (error) {
    if (isMoneyError(error)) return '0.00';
    throw error;
  }
}

function dec(v: MoneyInput): Decimal {
  return tryDec(v) ?? new MoneyDecimal(0);
}

function tryDec(v: MoneyInput): Decimal | null {
  if (typeof v === 'number') return Number.isFinite(v) ? new MoneyDecimal(v) : null;
  if (v == null) return null;
  try {
    return kernelDec(v);
  } catch {
    return null;
  }
}

function norm(d: Decimal): Decimal {
  return d.isZero() ? new MoneyDecimal(0) : d;
}

function quantizeText(d: Decimal): string {
  return norm(d.toDecimalPlaces(2, MoneyDecimal.ROUND_HALF_UP)).toFixed(2);
}

export function moneyText(v: MoneyInput): string {
  return quantizeText(dec(v));
}

export function tryMoneyText(v: MoneyInput): string | null {
  const d = tryDec(v);
  return d == null ? null : quantizeText(d);
}

const RATE_INPUT_PATTERN = /^-?\d+(\.\d+)?$/;

function parseRateInput(v: unknown): Decimal | null {
  const t = typeof v === 'string' ? v.trim() : v == null ? '' : String(v);
  if (t === '' || !RATE_INPUT_PATTERN.test(t)) return null;
  return new MoneyDecimal(t).toDecimalPlaces(2, MoneyDecimal.ROUND_HALF_UP);
}

export function normalizeRateInput(raw: string): string | null {
  const d = parseRateInput(raw);
  return d == null ? null : d.toFixed(2);
}

export function clampRateText(v: unknown, min: string, max: string, fallback: string): string {
  const d = parseRateInput(v);
  if (d == null) return fallback;
  if (d.lt(min)) return min;
  if (d.gt(max)) return max;
  return d.toFixed(2);
}

export function lineAmountText(unitPrice: MoneyInput, qty: MoneyInput): string {
  return lineAmount(dec(unitPrice), dec(qty));
}

export function sumText(...vals: MoneyInput[]): string {
  const total = vals.reduce<Decimal>((acc, v) => acc.plus(dec(v)), new MoneyDecimal(0));
  return moneyText(total);
}

export function subText(a: MoneyInput, b: MoneyInput): string {
  return moneyText(dec(a).minus(dec(b)));
}

export function modText(a: MoneyInput, b: MoneyInput): string {
  const dv = dec(b);
  if (dv.isZero()) return moneyText(0);
  return moneyText(dec(a).mod(dv.abs()));
}

export function ratioPriceText(price: MoneyInput, numerator: MoneyInput, denominator: MoneyInput): string {
  const den = dec(denominator);
  if (den.lte(0)) return moneyText(price);
  return moneyText(dec(price).times(dec(numerator)).div(den));
}

export function discountPriceText(unitPrice: MoneyInput, rate: string): string {
  try {
    return discountPrice(dec(unitPrice), rate);
  } catch {
    return moneyText(0);
  }
}

export function taxText(amount: MoneyInput, rate: string): string {
  try {
    return taxOf(dec(amount), rate);
  } catch {
    return moneyText(0);
  }
}

export function discountRateOf(listPrice: MoneyInput, discountedPrice: MoneyInput): string {
  const lp = dec(listPrice);
  const dp = dec(discountedPrice);
  if (lp.lte(0)) return DISCOUNT_RATE_DEFAULT_TEXT;
  if (dp.lt(0)) return DISCOUNT_RATE_MIN_TEXT;
  return kernelDiscountRateOf(lp, dp);
}

export function cmpMoney(a: MoneyInput, b: MoneyInput): -1 | 0 | 1 {
  return dec(a).cmp(dec(b)) as -1 | 0 | 1;
}
