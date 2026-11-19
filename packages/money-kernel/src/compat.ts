import type { Decimal } from 'decimal.js';
import { dec, describe, MoneyDecimal, type DecInput } from './decimal.js';
import { add, div, mul, neg, sub } from './arithmetic.js';
import { guardMagnitude, quantize } from './numeric.js';
import { textOf } from './text.js';
import { defineSpec, MAX_RATE, MIN_DISCOUNT_RATIO, MONEY_SPEC } from './constants.js';
import { MoneyError } from './errors.js';

export { MoneyError, MoneyDecimal, dec, describe, add, sub, neg, mul, div, type DecInput };

const COST_SPEC = defineSpec(12, 4);
const MIN_DISCOUNT_PERCENT = dec(MIN_DISCOUNT_RATIO).times(100);
const MAX_DISCOUNT_PERCENT = dec(MAX_RATE);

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

export function applyDiscountRate(unitPrice: DecInput, ratePercent: number): Decimal {
  if (typeof ratePercent !== 'number' || !Number.isFinite(ratePercent)) {
    throw new MoneyError('RATE_OUT_OF_RANGE', '非法折扣率: ' + describe(ratePercent));
  }
  const percent = dec(String(ratePercent));
  if (percent.lt(MIN_DISCOUNT_PERCENT) || percent.gt(MAX_DISCOUNT_PERCENT)) {
    throw new MoneyError('RATE_OUT_OF_RANGE', '折扣率须在 0.01–100 之间: ' + String(ratePercent));
  }
  return round2(mul(dec(unitPrice), String(ratePercent)).div(100));
}

export function lineAmount(unitPrice: DecInput, qty: DecInput): Decimal {
  return round2(mul(dec(unitPrice), dec(qty)));
}

function assertTaxRate(ratePercent: number): void {
  if (typeof ratePercent !== 'number' || !Number.isFinite(ratePercent)) {
    throw new MoneyError('RATE_OUT_OF_RANGE', '非法税率: ' + describe(ratePercent));
  }
  if (ratePercent < 0 || ratePercent > 100) {
    throw new MoneyError('RATE_OUT_OF_RANGE', '税率须在 0–100 之间: ' + String(ratePercent));
  }
}

export function taxOf(amount: DecInput, ratePercent: number): Decimal {
  assertTaxRate(ratePercent);
  return round2(mul(dec(amount), String(ratePercent)).div(100));
}

export function inclusiveSplit(gross: DecInput, ratePercent: number): { net: Decimal; tax: Decimal } {
  assertTaxRate(ratePercent);
  const g = round2(gross);
  if (g.isNegative()) throw new MoneyError('NEGATIVE_NOT_ALLOWED', '价税合计不能为负: ' + g.toFixed(2));
  if (g.isZero()) return { net: g, tax: g };
  const net = round2(g.div(add('1', mul(String(ratePercent), '0.01'))));
  return { net, tax: sub(g, net) };
}

function lineOf(net: Decimal, tax: Decimal): { net: string; tax: string; gross: string } {
  return { net: moneyText(net), tax: moneyText(tax), gross: moneyText(add(net, tax)) };
}

export function invoiceReference(
  items: ReadonlyArray<{ amount: DecInput; taxAmount: DecInput; taxRate: number }>,
  discount: DecInput,
): { net: string; tax: string; gross: string; lines: Array<{ net: string; tax: string; gross: string }> } {
  if (items.length === 0) {
    return { net: '0.00', tax: '0.00', gross: '0.00', lines: [] };
  }
  for (const item of items) assertTaxRate(item.taxRate);
  const grosses = items.map((item) => add(item.amount, item.taxAmount));
  const sumGross = add(...grosses);
  if (sumGross.isZero()) {
    return {
      net: '0.00',
      tax: '0.00',
      gross: '0.00',
      lines: items.map(() => lineOf(new MoneyDecimal(0), new MoneyDecimal(0))),
    };
  }
  let d = round2(discount);
  if (d.isNegative()) d = new MoneyDecimal(0);
  if (d.gt(sumGross)) d = sumGross;
  if (d.isZero()) {
    const tax = add(...items.map((item) => item.taxAmount));
    return {
      net: moneyText(sub(sumGross, tax)),
      tax: moneyText(tax),
      gross: moneyText(sumGross),
      lines: items.map((item) => lineOf(dec(item.amount), dec(item.taxAmount))),
    };
  }
  const shares = allocate(d, grosses);
  const parts: Array<{ net: string; tax: string; gross: string }> = [];
  let netSum = new MoneyDecimal(0);
  let taxSum = new MoneyDecimal(0);
  items.forEach((item, index) => {
    const netGross = sub(grosses[index]!, shares[index]!);
    if (netGross.isNegative()) {
      throw new MoneyError('INVARIANT_VIOLATION', '开票参考分摊出现负净额（内部不变量被破坏）');
    }
    const split = inclusiveSplit(netGross, item.taxRate);
    netSum = netSum.plus(split.net);
    taxSum = taxSum.plus(split.tax);
    parts.push(lineOf(split.net, split.tax));
  });
  return { net: moneyText(netSum), tax: moneyText(taxSum), gross: moneyText(sub(sumGross, d)), lines: parts };
}

export function allocate(total: DecInput, weights: DecInput[]): Decimal[] {
  const t = round2(dec(total));
  if (t.isNegative()) throw new MoneyError('NEGATIVE_NOT_ALLOWED', '分摊总额不能为负: ' + t.toFixed(2));
  if (weights.length === 0) throw new MoneyError('INVALID_WEIGHT', '分摊权重不能为空');
  const ds = weights.map((weight) => guardMagnitude(dec(weight), MONEY_SPEC));
  let scale = 0;
  for (const d of ds) {
    if (d.dp() > scale) scale = d.dp();
  }
  if (scale > 30) throw new MoneyError('SCALE_EXCEEDED', '分摊权重小数位过多（> 30 位）: ' + scale);
  const w = ds.map((d) => scaleToBigInt(d, scale));
  const sumW = w.reduce<bigint>((acc, x) => acc + x, 0n);
  if (sumW <= 0n) throw new MoneyError('INVALID_WEIGHT', '分摊权重之和须为正');
  const totalCents = BigInt(t.times(100).toFixed(0));
  const shares = w.map((x) => {
    const num = x * totalCents;
    let floor = num / sumW;
    let frac = num % sumW;
    if (frac < 0n) {
      floor -= 1n;
      frac += sumW;
    }
    return { floor, frac };
  });
  let remainder = totalCents - shares.reduce<bigint>((acc, s) => acc + s.floor, 0n);
  if (remainder < 0n || remainder > BigInt(shares.length)) {
    throw new MoneyError('INVARIANT_VIOLATION', '分摊守恒校验失败（内部不变量被破坏）');
  }
  const order = shares.map((_, i) => i).sort((a, b) => {
    const fa = shares[a]!.frac;
    const fb = shares[b]!.frac;
    return fa > fb ? -1 : fa < fb ? 1 : 0;
  });
  const cents = shares.map((s) => s.floor);
  for (let i = 0; remainder > 0n; i++, remainder -= 1n) {
    cents[order[i % order.length]!] += 1n;
  }
  return cents.map((c) => new MoneyDecimal(c.toString()).div(100).toDecimalPlaces(2));
}

function scaleToBigInt(d: Decimal, scale: number): bigint {
  const scaled = scale === 0 ? d : d.times(new MoneyDecimal(10).pow(scale));
  if (!scaled.isInteger()) {
    throw new MoneyError('INVARIANT_VIOLATION', '分摊权重无法精确升整: ' + d.toFixed());
  }
  return BigInt(scaled.toFixed(0));
}
