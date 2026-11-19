import type { Decimal } from 'decimal.js';
import { dec, DECIMAL_PRECISION, MoneyDecimal, type DecInput } from '../decimal.js';
import { MoneyError } from '../errors.js';
import { Money } from '../types.js';

export function allocate(total: Money, weights: DecInput[]): Money[] {
  const t = total.toDecimal();
  if (t.isNegative()) {
    throw new MoneyError('NEGATIVE_NOT_ALLOWED', '分摊总额不能为负: ' + total.toWire(), { total: total.toWire() });
  }
  if (weights.length === 0) {
    throw new MoneyError('INVALID_WEIGHT', '分摊权重不能为空', { weightCount: 0 });
  }
  const ds = weights.map((w) => dec(w));
  for (const d of ds) {
    if (d.isNegative()) {
      throw new MoneyError('NEGATIVE_NOT_ALLOWED', '分摊权重不能为负: ' + d.toFixed(), { weight: d.toFixed() });
    }
  }
  let scale = 0;
  for (const d of ds) {
    if (!d.isZero() && d.dp() > scale) scale = d.dp();
  }
  for (const d of ds) {
    if (d.isZero()) continue;
    const scaledDigits = d.precision() + (scale - d.dp());
    if (scaledDigits > DECIMAL_PRECISION) {
      throw new MoneyError('INVALID_WEIGHT', '分摊权重精度过高，无法精确升整', {
        weight: d.toFixed(),
        weightScale: scale,
        scaledDigits,
        precision: DECIMAL_PRECISION,
      });
    }
  }
  const w = ds.map((d) => scaleToBigInt(d, scale));
  const sumW = w.reduce<bigint>((acc, x) => acc + x, 0n);
  if (sumW <= 0n) {
    throw new MoneyError('INVALID_WEIGHT', '分摊权重之和须为正', { weightSum: sumW.toString() });
  }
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
    throw new MoneyError('INVARIANT_VIOLATION', '分摊守恒校验失败（内部不变量被破坏）', { totalCents: totalCents.toString(), remainder: remainder.toString() });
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
  return cents.map((c) => Money.from(new MoneyDecimal(c.toString()).div(100)));
}

function scaleToBigInt(d: Decimal, scale: number): bigint {
  const scaled = scale === 0 ? d : d.times(new MoneyDecimal(10).pow(scale));
  if (!scaled.isInteger()) {
    throw new MoneyError('INVARIANT_VIOLATION', '分摊权重无法精确升整: ' + d.toFixed(), { weight: d.toFixed() });
  }
  return BigInt(scaled.toFixed(0));
}
