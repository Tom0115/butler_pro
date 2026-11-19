import type { Decimal } from 'decimal.js';
import { dec, describe, MoneyDecimal, type DecInput } from './decimal.js';
import { add, div, mul, neg, sub } from './arithmetic.js';
import { quantize } from './numeric.js';
import { textOf } from './text.js';
import { defineSpec, MONEY_SPEC } from './constants.js';
import { Money, Quantity, Rate } from './types.js';
import { MoneyError } from './errors.js';
import { applyDiscountRate as kernelApplyDiscountRate } from './formula/discount.js';
import { lineAmount as kernelLineAmount } from './formula/line.js';
import { taxOf as kernelTaxOf, inclusiveSplit as kernelInclusiveSplit } from './formula/tax.js';
import { invoiceReference as kernelInvoiceReference } from './formula/invoice.js';
import { allocate as kernelAllocate } from './formula/allocate.js';

export { MoneyError, MoneyDecimal, dec, describe, add, sub, neg, mul, div, type DecInput };

const COST_SPEC = defineSpec(12, 4);

export function round2(value: DecInput): Decimal {
  return quantize(value, MONEY_SPEC);
}

export function round4(value: DecInput): Decimal {
  return quantize(value, COST_SPEC);
}

export function moneyText(value: DecInput): string {
  return textOf(value, MONEY_SPEC);
}

export const qtyText = moneyText;

export function moneyTextStrict(value: DecInput): string {
  return textOf(value, MONEY_SPEC, true);
}

export function costText(value: DecInput): string {
  return textOf(value, COST_SPEC);
}

export function costTextStrict(value: DecInput): string {
  return textOf(value, COST_SPEC, true);
}

export function toCents(value: DecInput): number {
  const centsValue = quantize(value, MONEY_SPEC).times(100);
  const n = centsValue.toNumber();
  if (!centsValue.isInteger() || !Number.isSafeInteger(n)) {
    throw new MoneyError('OUT_OF_RANGE', '金额超出可安全换算范围: ' + describe(value));
  }
  return n;
}

export function fromCents(centsValue: number): Decimal {
  if (!Number.isSafeInteger(centsValue)) {
    throw new MoneyError('OUT_OF_RANGE', '非法分值: ' + String(centsValue));
  }
  return new MoneyDecimal(centsValue).div(100).toDecimalPlaces(2);
}

function moneyOf(value: DecInput): Money {
  return Money.from(round2(value));
}

function rateOf(ratePercent: number): Rate {
  return Rate.percent(String(ratePercent));
}

export function applyDiscountRate(unitPrice: DecInput, ratePercent: number): Decimal {
  return kernelApplyDiscountRate(moneyOf(unitPrice), rateOf(ratePercent)).toDecimal();
}

export function lineAmount(unitPrice: DecInput, qty: DecInput): Decimal {
  return kernelLineAmount(moneyOf(unitPrice), Quantity.from(round2(qty))).toDecimal();
}

export function taxOf(amount: DecInput, ratePercent: number): Decimal {
  return kernelTaxOf(moneyOf(amount), rateOf(ratePercent)).toDecimal();
}

export function inclusiveSplit(gross: DecInput, ratePercent: number): { net: Decimal; tax: Decimal } {
  const split = kernelInclusiveSplit(moneyOf(gross), rateOf(ratePercent));
  return { net: split.net.toDecimal(), tax: split.tax.toDecimal() };
}

export function invoiceReference(
  items: ReadonlyArray<{ amount: DecInput; taxAmount: DecInput; taxRate: number }>,
  discount: DecInput,
): { net: string; tax: string; gross: string; lines: Array<{ net: string; tax: string; gross: string }> } {
  const ref = kernelInvoiceReference(
    items.map((item) => ({
      netAmount: moneyOf(item.amount),
      taxAmount: moneyOf(item.taxAmount),
      taxRate: rateOf(item.taxRate),
    })),
    moneyOf(discount),
  );
  return {
    net: ref.net.toWire(),
    tax: ref.tax.toWire(),
    gross: ref.gross.toWire(),
    lines: ref.lines.map((line) => ({ net: line.net.toWire(), tax: line.tax.toWire(), gross: line.gross.toWire() })),
  };
}

export function allocate(total: DecInput, weights: DecInput[]): Decimal[] {
  return kernelAllocate(moneyOf(total), weights).map((part) => part.toDecimal());
}
