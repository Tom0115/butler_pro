import Decimal from 'decimal.js';

/**
 * 金额计算唯一入口（AGENTS 9.10 钱相关设计）：
 * 一切钱的算术只出现在本模块，业务代码禁止散写 qty * price。
 *
 * - 全局 half-up（四舍五入，商业口径）
 * - 输入收口 dec()：接受 Decimal/string/number；number 先转 string 再进 Decimal，
 *   避免浮点字面量尾差进入运算（(1.005).toString() === '1.005'，语义安全）
 * - 调用方负责舍入时机：行金额 mul 后 round2，成本/均价 round4
 * - 分摊 allocate 用最大余数法，保证 Σ分摊 ≡ 总额（一分不差）
 */

Decimal.set({ precision: 20, rounding: Decimal.ROUND_HALF_UP });

export type DecInput = Decimal | number | string;

/** 任意输入收口为 Decimal；number 经 toString 语义转换，非法值抛错 */
export function dec(v: DecInput): Decimal {
  if (v instanceof Decimal) return v;
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) throw new Error(`非法金额: ${v}`);
    return new Decimal(v.toString());
  }
  return new Decimal(v);
}

export function add(...vals: DecInput[]): Decimal {
  return vals.reduce<Decimal>((acc, v) => acc.plus(dec(v)), new Decimal(0));
}

export function sub(a: DecInput, b: DecInput): Decimal {
  return dec(a).minus(dec(b));
}

/** 乘法：不自动舍入，调用方按字段位宽 round2（金额）/round4（成本） */
export function mul(a: DecInput, b: DecInput): Decimal {
  return dec(a).times(dec(b));
}

/** 除法：不自动舍入；除 0 显式抛错 */
export function div(a: DecInput, b: DecInput): Decimal {
  const d = dec(b);
  if (d.isZero()) throw new Error('除数为 0');
  return dec(a).div(d);
}

/** 金额舍入：half-up 到 2 位（DB decimal(12,2)） */
export function round2(v: DecInput): Decimal {
  return dec(v).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
}

/** 成本/均价舍入：half-up 到 4 位（DB decimal(12,4)） */
export function round4(v: DecInput): Decimal {
  return dec(v).toDecimalPlaces(4, Decimal.ROUND_HALF_UP);
}

/**
 * 最大余数法分摊（9.10）：把 total（两位小数、非负）按 weights 比例拆成 n 份，
 * 每份向下取到分，尾差按理论值小数部分降序逐份 +0.01 分完。
 * 保证 Σ结果 ≡ round2(total)。权重可为 0（得 0 份）；总额为负/权重和非正抛错。
 */
export function allocate(total: DecInput, weights: number[]): Decimal[] {
  const t = round2(dec(total));
  if (t.isNegative()) throw new Error(`分摊总额不能为负: ${t.toFixed(2)}`);
  if (weights.length === 0) throw new Error('分摊权重不能为空');
  const wSum = weights.reduce((acc, w) => acc + w, 0);
  if (!(wSum > 0)) throw new Error(`分摊权重之和须为正: ${wSum}`);

  // 以"分"为整数单位运算；12,2 位宽的 cents 最大约 1e12，在 number 安全整数内
  const totalCents = Number(t.times(100));
  const wDec = dec(wSum);
  const floors: number[] = [];
  const fracs: Array<{ i: number; frac: Decimal }> = [];
  let flooredSum = 0;
  weights.forEach((weight, i) => {
    const exact =
      weight === 0 || totalCents === 0
        ? new Decimal(0)
        : dec(weight).div(wDec).times(totalCents);
    const f = exact.toDecimalPlaces(0, Decimal.ROUND_FLOOR);
    const fNum = Number(f);
    floors.push(fNum);
    flooredSum += fNum;
    fracs.push({ i, frac: exact.minus(f) });
  });

  let remainder = totalCents - flooredSum; // 恒 ≥ 0 的整数分
  fracs.sort((a, b) => b.frac.comparedTo(a.frac)); // 小数部分降序吃尾差
  for (let k = 0; remainder > 0; k++, remainder--) {
    floors[fracs[k % fracs.length]!.i] += 1;
  }
  return floors.map((c) => new Decimal(c).div(100).toDecimalPlaces(2));
}
