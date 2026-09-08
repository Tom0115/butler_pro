import Decimal from 'decimal.js';
import {
  MAX_MONEY_2 as WIRE_MAX_MONEY_2,
  MAX_MONEY_4 as WIRE_MAX_MONEY_4,
  MAX_DISCOUNT_RATE,
  MIN_DISCOUNT_RATE,
  isMoneyTextShape,
} from '@butler/api-contracts';

// ---------------------------------------------------------------------------
// 金额计算引擎（唯一算术入口）
// - 运算层：Decimal（任意精度），不混用 number
// - 传输层：string canonical（"12.30"），由 moneyText/costText 出口
// - number 全域禁入（类型 + 运行时双保险），整数分桥（toCents/fromCents）除外
// - 舍入：half-up 商业口径，round2（金额）/ round4（成本）为唯一取整点
// - 分摊：最大余数法（BigInt 精确整数分），Σ ≡ 总额一分不差
// 错误：fail-fast → MoneyError（服务层转 BizException）
// ---------------------------------------------------------------------------

export class MoneyError extends Error {
  constructor(
    message: string,
    /** 建议映射的业务错误码（ERR.MONEY.*），服务层转 BizException 时使用 */
    public readonly code: 'MONEY_INVALID' | 'MONEY_OUT_OF_RANGE' = 'MONEY_INVALID',
  ) {
    super(message);
    this.name = 'MoneyError';
  }
}

// ---------------------------------------------------------------------------
// 运算引擎与值域护栏
// ---------------------------------------------------------------------------

// Decimal 隔离实例（precision 50，half-up），不污染全局
const MoneyDecimal = Decimal.clone({ precision: 50, rounding: Decimal.ROUND_HALF_UP });

// 值域上限（唯一来源 = api-contracts）
export const MAX_MONEY_2 = new Decimal(WIRE_MAX_MONEY_2);
export const MAX_MONEY_4 = new Decimal(WIRE_MAX_MONEY_4);

export type DecInput = string | Decimal;

// 输入的稳定描述（错误消息用；不参与任何金额运算）
function describe(v: unknown): string {
  return typeof v === 'object' && v !== null ? Object.prototype.toString.call(v) : String(v);
}

/**
 * 统一入口：任意输入 → Decimal
 * - Decimal 放行（兼容 Prisma 等跨实例）
 * - string 过 isMoneyTextShape(v, 4) 形态预检，再 new Decimal
 * - 其他（number/null/undefined）fail-fast
 */
export function dec(v: DecInput): Decimal {
  if (Decimal.isDecimal(v)) return v;
  if (typeof v === 'string') {
    if (!isMoneyTextShape(v, 4)) throw new MoneyError(`非法金额: ${v}`);
    try {
      return new MoneyDecimal(v);
    } catch {
      throw new MoneyError(`非法金额: ${v}`);
    }
  }
  throw new MoneyError(`非法金额入参（必须是十进制文本或 Decimal，禁止 number）: ${describe(v)}`);
}

// -0 归一：杜绝 "-0" 落库/外显
function norm(d: Decimal): Decimal {
  return d.isZero() ? new MoneyDecimal(0) : d;
}

// 值域护栏 decimal(12,2)
function guard2(d: Decimal): Decimal {
  const v = norm(d);
  if (v.abs().gt(MAX_MONEY_2)) throw new MoneyError(`金额超出允许范围: ${v.toFixed()}`, 'MONEY_OUT_OF_RANGE');
  return v;
}

// 值域护栏（decimal(12,4)）：均价/成本用
function guard4(d: Decimal): Decimal {
  const v = norm(d);
  if (v.abs().gt(MAX_MONEY_4)) throw new MoneyError(`成本超出允许范围: ${v.toFixed()}`, 'MONEY_OUT_OF_RANGE');
  return v;
}

// ---------------------------------------------------------------------------
// 基础算术（加/减/负/乘/除）
// ---------------------------------------------------------------------------

export function add(...vals: DecInput[]): Decimal {
  return guard2(vals.reduce<Decimal>((acc, v) => acc.plus(dec(v)), new MoneyDecimal(0)));
}

export function sub(a: DecInput, b: DecInput): Decimal {
  return guard2(dec(a).minus(dec(b)));
}

// 取负（出库/冲正方向用）：changeStock 的 DecInput 入参不便写负号字面量
export function neg(v: DecInput): Decimal {
  return guard2(dec(v).negated());
}

// 乘法：不自动舍入，调用方按字段位宽 round2（金额）/round4（成本）；guard2 供落库前校验
export function mul(a: DecInput, b: DecInput): Decimal {
  return dec(a).times(dec(b));
}

// 除法：不自动舍入；除 0 显式抛 MoneyError
export function div(a: DecInput, b: DecInput): Decimal {
  const d = dec(b);
  if (d.isZero()) throw new MoneyError('除数为 0');
  return dec(a).div(d);
}

// ---------------------------------------------------------------------------
// 舍入与 wire 出口（canonical 文本是金额的序列化唯一出口）
// ---------------------------------------------------------------------------

// 金额舍入：half-up 到 2 位（DB decimal(12,2)）；落库前 guard2 校验
export function round2(v: DecInput): Decimal {
  return guard2(dec(v).toDecimalPlaces(2, Decimal.ROUND_HALF_UP));
}

// 成本/均价舍入：half-up 到 4 位（DB decimal(12,4)）；落库前 guard4 校验
export function round4(v: DecInput): Decimal {
  return guard4(dec(v).toDecimalPlaces(4, Decimal.ROUND_HALF_UP));
}

// wire 出口：两位小数文本（"12.30"），响应组装唯一出口
export function moneyText(v: DecInput): string {
  return round2(v).toFixed(2);
}

// 数量 wire 出口：口径同金额（decimal(12,2)），语义独立命名
export const qtyText = moneyText;

// 成本/均价 wire 出口：四位小数文本（"12.3000"），响应组装唯一出口
export function costText(v: DecInput): string {
  return round4(v).toFixed(4);
}

// ---------------------------------------------------------------------------
// 整数分桥（全模块唯一 number 出口，FIFO 核销专用）
// ---------------------------------------------------------------------------

// 金额 → 整数分（先 round2 再 ×100），安全整数护栏兜底
export function toCents(v: DecInput): number {
  const cents = round2(v).times(100);
  const n = cents.toNumber();
  if (!cents.isInteger() || !Number.isSafeInteger(n)) {
    throw new MoneyError(`金额超出可安全换算范围: ${describe(v)}`, 'MONEY_OUT_OF_RANGE');
  }
  return n;
}

// 整数分 → Decimal（两位小数，含 -0 归一）；非安全整数输入抛 MoneyError
export function fromCents(cents: number): Decimal {
  if (!Number.isSafeInteger(cents)) throw new MoneyError(`非法分值: ${cents}`);
  return centsToDecimal(BigInt(cents));
}

// BigInt 分值 → Decimal 两位小数（fromCents 与 allocate 共用核心；÷100 恒可整除，精确无舍入）
function centsToDecimal(cents: bigint): Decimal {
  return norm(new MoneyDecimal(cents.toString()).div(100).toDecimalPlaces(2));
}

// ---------------------------------------------------------------------------
// 业务规则（折扣价 / 行金额）
// ---------------------------------------------------------------------------

// 折扣率合法范围（0.01–100，百分比语义 100 = 无折扣）：唯一来源 = 契约包，
export { MAX_DISCOUNT_RATE, MIN_DISCOUNT_RATE };

/**
 * 折扣价：round2(单价 × 折扣率 / 100)
 * - 折扣率百分比语义（80 = 8 折，100 = 无折扣）
 * - rate 经 String(rate) 转 Decimal，杜绝 double 污染
 */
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

// ---------------------------------------------------------------------------
// 分摊（最大余数法，BigInt 精确整数分）
// ---------------------------------------------------------------------------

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

/** d × 10^scale 升为 BigInt 整数（precision 50 内精确；isInteger 断言兜底防御） */
function scaleToBigInt(d: Decimal, scale: number): bigint {
  const scaled = scale === 0 ? d : d.times(new MoneyDecimal(10).pow(scale));
  if (!scaled.isInteger()) {
    throw new MoneyError(`分摊权重无法精确升整: ${d.toFixed()}`);
  }
  return BigInt(scaled.toFixed(0));
}
