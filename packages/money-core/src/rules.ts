import { MAX_DISCOUNT_RATE, MIN_DISCOUNT_RATE } from './constants.js';
import { MoneyError } from './money-error.js';
import {
  add,
  centsToDecimal,
  dec,
  describe,
  guard2,
  moneyText,
  MoneyDecimal,
  mul,
  round2,
  sub,
  type DecInput,
} from './engine.js';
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

// 行税额：round2(不含税金额 × 税率 ÷ 100)——价外税，计入应收（2026-09-26 口径升级）：
// 成交价为不含税单价，应收 = Σ(金额 + 税额) − 整单优惠（收款链），价税合计 = 金额 + 税额
// （加法天然恒等，无价内拆分的尾差问题）。税率自由输入（0–100 两位小数由契约层
// taxRateSchema 把关，TAX_RATE_OPTIONS 仅为候选下拉展示清单）；rate 经 String(rate)
// 转 Decimal 杜绝 double 污染，此处只拦 0–100 范围
export function taxOf(amount: DecInput, ratePercent: number): Decimal {
  assertTaxRate(ratePercent);
  return round2(mul(dec(amount), String(ratePercent)).div(100));
}

// 税率护栏共享段（taxOf 与 inclusiveSplit 同一防线）
function assertTaxRate(ratePercent: number): void {
  if (typeof ratePercent !== 'number' || !Number.isFinite(ratePercent)) {
    throw new MoneyError(`非法税率: ${describe(ratePercent)}`);
  }
  if (ratePercent < 0 || ratePercent > 100) {
    throw new MoneyError(`税率须在 0–100 之间: ${ratePercent}`);
  }
}

// 价税合计倒挤拆分（开票参考的净额口径）：不含税 = round2(价税合计 ÷ (1 + 税率/100))，
// 税额 = 价税合计 − 不含税——减法倒挤保证 net + tax ≡ 价税合计一分不差，杜绝两值分别
// 舍入的尾差。入口是价税合计而非不含税金额：整单优惠按行价税占比摊到行后，净开票
// 参考只能从净价税合计反拆（净不含税 ÷ 净税率正算无法保证加回恒等）。无税（率 0）时
// net = 价税合计、tax = 0
export function inclusiveSplit(gross: DecInput, ratePercent: number): { net: Decimal; tax: Decimal } {
  assertTaxRate(ratePercent);
  const g = round2(gross);
  if (g.isNegative()) throw new MoneyError(`价税合计不能为负: ${g.toFixed(2)}`);
  if (g.isZero()) return { net: g, tax: g };
  const net = round2(g.div(add('1', mul(String(ratePercent), '0.01'))));
  return { net, tax: sub(g, net) };
}

// 开票参考推导（2026-09-26，前后端同源唯一实现；纯展示派生不落库）：
// - 行价税合计 = 行金额 + 行税额（两位精确加法）
// - 无优惠：税额参考 = Σ行税额、不含税参考 = Σ行金额（价外正算快照即票面，恒等成立）
// - 有优惠：税基按净额——优惠按行价税合计占比最大余数法摊到行（allocate，Σ分摊 ≡ 优惠），
//   行内按净价税合计 inclusiveSplit 倒挤；Σ(不含税 + 税额) ≡ Σ行价税合计 − 优惠 一分不差
// - 优惠入参防御性钳制到 [0, Σ行价税合计]（正常路径由 applyOrderDiscount 在落库前钳好）
// - 出口三值恒等：net + tax = gross；全零单（Σ价税 = 0）直接返回三零
// - lines 行级净额拆分（开票清单逐行填票用）：与合计同套逻辑，行 net + tax = 行 gross
export function invoiceReference(
  items: ReadonlyArray<{ amount: DecInput; taxAmount: DecInput; taxRate: number }>,
  discount: DecInput,
): { net: string; tax: string; gross: string; lines: Array<{ net: string; tax: string; gross: string }> } {
  const lineOf = (net: Decimal, tax: Decimal): { net: string; tax: string; gross: string } => ({
    net: moneyText(net),
    tax: moneyText(tax),
    gross: moneyText(add(net, tax)),
  });
  if (items.length === 0) {
    return { net: '0.00', tax: '0.00', gross: '0.00', lines: [] };
  }
  // 税率前置校验（2026-10-21 审计）：两条分支必须**一致**地拒绝非法税率。
  // 原来只有「有优惠」分支经 inclusiveSplit 触发 assertTaxRate，而「无优惠」分支
  // 直接取行快照、从不校验——同一函数对同一非法输入（如 101）视优惠是否为 0 而
  // 报错或不报错，属防御不一致。这里统一前置，两个分支行为一致。
  for (const item of items) assertTaxRate(item.taxRate);
  const grosses = items.map((i) => add(i.amount, i.taxAmount));
  const sumGross = add(...grosses);
  if (sumGross.isZero()) {
    return { net: '0.00', tax: '0.00', gross: '0.00', lines: items.map(() => lineOf(new MoneyDecimal(0), new MoneyDecimal(0))) };
  }
  let d = round2(discount);
  if (d.isNegative()) d = new MoneyDecimal(0);
  if (d.gt(sumGross)) d = sumGross;
  if (d.isZero()) {
    const tax = add(...items.map((i) => i.taxAmount));
    return {
      net: moneyText(sub(sumGross, tax)),
      tax: moneyText(tax),
      gross: moneyText(sumGross),
      lines: items.map((i) => lineOf(dec(i.amount), dec(i.taxAmount))),
    };
  }
  const shares = allocate(d, grosses);
  const parts: Array<{ net: string; tax: string; gross: string }> = [];
  let netSum = new MoneyDecimal(0);
  let taxSum = new MoneyDecimal(0);
  items.forEach((item, i) => {
    const netGross = sub(grosses[i]!, shares[i]!);
    if (netGross.isNegative()) {
      throw new MoneyError('开票参考分摊出现负净额（内部不变量被破坏）');
    }
    const { net, tax } = inclusiveSplit(netGross, item.taxRate);
    netSum = netSum.plus(net);
    taxSum = taxSum.plus(tax);
    parts.push(lineOf(net, tax));
  });
  return { net: moneyText(netSum), tax: moneyText(taxSum), gross: moneyText(sub(sumGross, d)), lines: parts };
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
