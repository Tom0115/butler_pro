import { dec, MoneyDecimal, type DecInput } from '../decimal.js';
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
  const w = ds.map((d) => {
    const cents = d.times(100);
    if (!cents.isInteger()) {
      throw new MoneyError('INVALID_WEIGHT', '分摊权重最多两位小数: ' + d.toFixed(), { weight: d.toFixed() });
    }
    return BigInt(cents.toFixed(0));
  });
  const sumW = w.reduce<bigint>((acc, x) => acc + x, 0n);
  if (sumW <= 0n) {
    throw new MoneyError('INVALID_WEIGHT', '分摊权重之和须为正', { weightSum: sumW.toString() });
  }
  const totalCents = BigInt(t.times(100).toFixed(0));
  const shares = w.map((x) => {
    const num = x * totalCents;
    return { floor: num / sumW, frac: num % sumW };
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
