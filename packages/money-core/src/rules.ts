import { MAX_DISCOUNT_RATE, MIN_DISCOUNT_RATE } from './constants.js';
import { MoneyError } from './money-error.js';
import { centsToDecimal, dec, describe, div, guard2, MoneyDecimal, mul, round2, type DecInput } from './engine.js';
import type { Decimal } from 'decimal.js';

// ---------------------------------------------------------------------------
// 金额业务规则（内核算术之上的公式层，前后端共用口径）：
// 折扣价 / 行金额 / 最大余数法分摊。
// 前端预览与服务端落库必须经同一公式与同一取整点，禁止两端各自实现。
// ---------------------------------------------------------------------------

// 折扣率合法范围（0.01–100，百分比语义 100 = 无折扣）：唯一来源 = constants，
// 契约包 discountRateSchema 与前端展示钳制同源消费

// 折扣价：round2(单价 × 折扣率 / 100)
// - 折扣率百分比语义（80 = 8 折，100 = 无折扣）
// - rate 经 String(rate) 转 Decimal，杜绝 double 污染
export function applyDiscountRate(unitPrice: DecInput, ratePercent: number): Decimal {
  if (typeof ratePercent !== 'number' || !Number.isFinite(ratePercent)) {
    throw new MoneyError(`非法折扣率: ${describe(ratePercent)}`);
  }
  if (ratePercent < MIN_DISCOUNT_RATE || ratePercent > MAX_DISCOUNT_RATE) {
    throw new MoneyError(`折扣率须在 ${MIN_DISCOUNT_RATE}–${MAX_DISCOUNT_RATE} 之间: ${ratePercent}`);
  }
  return round2(mul(dec(unitPrice), String(ratePercent)).div(100));
}

// 行金额：round2(单价 × 数量)
export function lineAmount(unitPrice: DecInput, qty: DecInput): Decimal {
  return round2(mul(dec(unitPrice), dec(qty)));
}

// 开票参考结果（canonical 两位文本；纯展示派生，不落库不进应收）
export interface InvoiceTaxSplit {
  base: string;
  taxAmount: string;
  amountExTax: string;
}

/**
 * 价税拆分参考（2026-09-25，D9 要票）：把含税成交额按法定税率拆成 不含税 + 税额，
 * 供开票系统抄录。含税经营假设（成交价即价税合计），税从价内拆出而非价外加：
 * - 基数按要票行占比摊整单优惠：base = round2(净额 × 要票行合计 ÷ 折前合计)——
 *   全要票单退化为 base = 净额（优惠天然全额摊入）
 * - 税额 = round2(base × rate ÷ (100 + rate))；不含税 = base − 税额（反向减，
 *   不含税 + 税额 ≡ base 恒等零尾差——价税拆分最常见的一分钱坑在此封死）
 * - 无要票行 / 折前 ≤ 0 返回 null（调用方不展示）
 */
export function invoiceTaxSplit(args: {
  /** 折后净额（应收口径） */
  netTotal: DecInput;
  /** 折前合计（= 净额 + 整单优惠 = Σ行金额） */
  grossTotal: DecInput;
  /** 要票行金额合计（折前口径，恒 ≤ grossTotal） */
  invoiceLinesAmount: DecInput;
  /** 法定税率百分比（如 13） */
  taxRatePercent: number;
}): InvoiceTaxSplit | null {
  if (typeof args.taxRatePercent !== 'number' || !Number.isFinite(args.taxRatePercent) || args.taxRatePercent <= 0) {
    throw new MoneyError(`非法税率: ${describe(args.taxRatePercent)}`);
  }
  const gross = dec(args.grossTotal);
  const inv = dec(args.invoiceLinesAmount);
  if (inv.lte(0) || gross.lte(0)) return null;
  const base = round2(div(mul(dec(args.netTotal), inv), gross));
  const rate = String(args.taxRatePercent);
  const taxAmount = round2(div(mul(base, rate), new MoneyDecimal(100).plus(rate)));
  return {
    base: base.toFixed(2),
    taxAmount: taxAmount.toFixed(2),
    amountExTax: base.minus(taxAmount).toFixed(2),
  };
}

/**
 * 最大余数法分摊：总额按权重拆成 n 份，Σ结果 ≡ round2(total) 一分不差
 * - 权重可为 0（得 0 份），权重和为负/为 0 抛错
 * - 内部全程 BigInt 整数分（无浮点、无精度近似）
 * - 权重小数位 ≤ 30 位（放大后有效位 ≤ 40 < precision 50）
 */
export function allocate(total: DecInput, weights: DecInput[]): Decimal[] {
  const t = round2(dec(total));
  if (t.isNegative()) throw new MoneyError(`分摊总额不能为负: ${t.toFixed(2)}`);
  if (weights.length === 0) throw new MoneyError('分摊权重不能为空');

  const ds = weights.map((w) => guard2(dec(w)));
  let scale = 0; // 权重小数位上限（计数非金额，number 仅作数组下标/位数用途）
  for (const d of ds) {
    if (d.dp() > scale) scale = d.dp();
  }
  if (scale > 30) throw new MoneyError(`分摊权重小数位过多（> 30 位）: ${scale}`);

  const W = ds.map((d) => scaleToBigInt(d, scale));
  const S = W.reduce<bigint>((acc, w) => acc + w, 0n);
  if (S <= 0n) throw new MoneyError('分摊权重之和须为正');
  // 总额整数分：round2 后 ≤ 2 位小数，×100 为精确整数，toFixed(0) 即精确十进制文本
  const T = BigInt(t.times(100).toFixed(0));

  // floor(W_i×T/S) 与余数分子 r ∈ [0, S)：BigInt 除法向零截断，被除数为负时退一位补成真 floor
  const shares = W.map((w) => {
    const num = w * T;
    let floor = num / S;
    let fracNum = num % S;
    if (fracNum < 0n) {
      floor -= 1n;
      fracNum += S;
    }
    return { floor, fracNum };
  });

  let remainder = T - shares.reduce<bigint>((acc, s) => acc + s.floor, 0n);
  if (remainder < 0n || remainder > BigInt(shares.length)) {
    throw new MoneyError('分摊守恒校验失败（内部不变量被破坏）');
  }

  // 按余数分子降序吃尾差；相等时保持原序（ES2019+ sort 稳定）
  const order = shares.map((_, i) => i).sort((a, b) => {
    const fa = shares[a]!.fracNum;
    const fb = shares[b]!.fracNum;
    return fa > fb ? -1 : fa < fb ? 1 : 0;
  });
  const cents = shares.map((s) => s.floor);
  for (let i = 0; remainder > 0n; i++, remainder -= 1n) {
    cents[order[i % order.length]!] += 1n;
  }
  return cents.map(centsToDecimal);
}

// d × 10^scale 升为 BigInt 整数（precision 50 内精确；isInteger 断言兜底防御）
function scaleToBigInt(d: Decimal, scale: number): bigint {
  const scaled = scale === 0 ? d : d.times(new MoneyDecimal(10).pow(scale));
  if (!scaled.isInteger()) {
    throw new MoneyError(`分摊权重无法精确升整: ${d.toFixed()}`);
  }
  return BigInt(scaled.toFixed(0));
}
