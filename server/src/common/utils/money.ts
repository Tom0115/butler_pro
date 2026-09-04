import Decimal from 'decimal.js';
import {
  MAX_MONEY_2 as WIRE_MAX_MONEY_2,
  MAX_MONEY_4 as WIRE_MAX_MONEY_4,
  MAX_DISCOUNT_RATE,
  MIN_DISCOUNT_RATE,
  isMoneyTextShape,
} from '@butler/api-contracts';

/**
 * 金额计算唯一入口（AGENTS 9.10 钱相关设计；2026-09-05 全链路字符串化定稿）。
 * 一切钱的算术只出现在本模块，业务代码禁止散写 qty * price。
 *
 * 金额值分三层，边界清晰：
 * - 表示/传输/存储层 = string：canonical 十进制文本是金额在 DB、wire、业务入参的唯一形态
 *   （两位 "12.30" / 成本四位 "1.2345"），出口统一经 moneyText/qtyText/costText
 * - 运算层 = Decimal（decimal.js 任意精度十进制，按十进制位存储、非浮点）：等价"字符串安全"，
 *   precision 50 保证中间乘除不丢位；Decimal 只在本模块与计算链内部流转，不出 wire
 * - number 全域禁入：DecInput 不含 number，dec() 对运行时混入的 number fail-fast；
 *   唯一 number 出口 = toCents/fromCents 整数分桥（FIFO 核销内部域，AGENTS 9.10 "FIFO 例外"，
 *   |分值| ≤ 1e12 是 2^53 内的精确整数，isSafeInteger 护栏，无浮点风险）
 *
 * 舍入策略（显式且唯一）：half-up（商业口径四舍五入）——行金额/折扣价 round2 为唯一取整点，
 * 成本/均价 round4；分摊 = 最大余数法（尾差按小数部分降序逐份 +1 分，Σ ≡ 总额一分不差）。
 *
 * 错误处理：非法输入 fail-fast 抛 MoneyError（带建议错误码 MONEY_INVALID / MONEY_OUT_OF_RANGE），
 * 服务层捕获后转 BizException(ERR.MONEY.*)——绝不产出 NaN/Infinity/超位宽值，也不漏成 500。
 */

// ---------------------------------------------------------------------------
// 错误类型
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

/**
 * 隔离配置的 Decimal 子类：precision 50 保证中间乘除不被静默舍入；
 * 不用全局 Decimal.set（会污染进程内其他 decimal.js 使用方）；
 * half-up 为本模块唯一舍入模式，位宽护栏同时保证 toString 永不输出指数形式
 * （decimal.js 对 ≥1e21 输出科学计数法，护栏上限远低于该阈值）。
 */
const MoneyDecimal = Decimal.clone({ precision: 50, rounding: Decimal.ROUND_HALF_UP });

// 值域护栏 = DB 位宽上限：decimal(12,2) 最大 9999999999.99；decimal(12,4) 最大 999999.9999。
// 上限常量唯一来源 = api-contracts（铁律 4，canonical 文本）
export const MAX_MONEY_2 = new Decimal(WIRE_MAX_MONEY_2);
export const MAX_MONEY_4 = new Decimal(WIRE_MAX_MONEY_4);

/**
 * 金额入参形态（strict string 模式）：
 * - string：canonical/最多两位十进制文本（wire 与业务入参唯一形态，zod 输入层已归一）
 * - Decimal：计算链内部传递与 Prisma decimal 字段读取值（dec() 经 Decimal.isDecimal
 *   跨实例识别 Prisma 自带的 Decimal 实现）
 * number 不在类型内——这是"全链路禁止中间转 number"的类型层保证。
 */
export type DecInput = string | Decimal;

/** 输入的稳定描述（错误消息用；不参与任何金额运算） */
function describe(v: unknown): string {
  return typeof v === 'object' && v !== null ? Object.prototype.toString.call(v) : String(v);
}

/**
 * 任意输入收口为 Decimal——本模块一切运算的统一入口。
 * - Decimal 经 Decimal.isDecimal 放行（比 instanceof 更宽：兼容 Prisma 等另一模块实例的
 *   同名实现，如 DB decimal 字段读取值），不做形态检查；
 * - string 先过契约同源的形态预检（isMoneyTextShape，最宽按成本 4 位小数）：拒绝
 *   "1e3"/"+5"/".5"/" 12"/超 4 位小数等非人类可读形态——wire 金额/数量 ≤2 位、
 *   成本文本 ≤4 位（DB decimal(12,4) ::text），超 4 位只可能是未取整中间值被误序列化，
 *   fail-fast 优于静默吞掉；值域不在此校验，由出口 guard2/guard4 按字段位宽把关；
 * - 其余类型（number、null、undefined、对象等，类型层已不可能，拦截绕过类型的运行时脏输入）一律 fail-fast。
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

/** -0 归一：所有出口统一过此函数，杜绝 "-0" 落库/外显 */
function norm(d: Decimal): Decimal {
  return d.isZero() ? new MoneyDecimal(0) : d;
}

/** 值域护栏（decimal(12,2)）：超限抛 MoneyError */
function guard2(d: Decimal): Decimal {
  const v = norm(d);
  if (v.abs().gt(MAX_MONEY_2)) throw new MoneyError(`金额超出允许范围: ${v.toFixed()}`, 'MONEY_OUT_OF_RANGE');
  return v;
}

/** 值域护栏（decimal(12,4)）：均价/成本用 */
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

/** 取负（出库/冲正方向用）：changeStock 的 DecInput 入参不便写负号字面量 */
export function neg(v: DecInput): Decimal {
  return guard2(dec(v).negated());
}

/** 乘法：不自动舍入，调用方按字段位宽 round2（金额）/round4（成本）；guard2 供落库前校验 */
export function mul(a: DecInput, b: DecInput): Decimal {
  return dec(a).times(dec(b));
}

/** 除法：不自动舍入；除 0 显式抛 MoneyError */
export function div(a: DecInput, b: DecInput): Decimal {
  const d = dec(b);
  if (d.isZero()) throw new MoneyError('除数为 0');
  return dec(a).div(d);
}

// ---------------------------------------------------------------------------
// 舍入与 wire 出口（canonical 文本是金额的序列化唯一出口）
// ---------------------------------------------------------------------------

/** 金额舍入：half-up 到 2 位（DB decimal(12,2)），含值域护栏与 -0 归一 */
export function round2(v: DecInput): Decimal {
  return guard2(dec(v).toDecimalPlaces(2, Decimal.ROUND_HALF_UP));
}

/** 成本/均价舍入：half-up 到 4 位（DB decimal(12,4)） */
export function round4(v: DecInput): Decimal {
  return guard4(dec(v).toDecimalPlaces(4, Decimal.ROUND_HALF_UP));
}

/**
 * 金额 wire 出口：canonical 两位小数文本（"12.30"）。
 * 响应组装唯一出口——契约 moneyDtoSchema 按此形态强校验，禁止散写 Number(x)/toFixed(x)。
 */
export function moneyText(v: DecInput): string {
  return round2(v).toFixed(2);
}

/** 数量 wire 出口：口径同金额（decimal(12,2)），语义独立命名 */
export const qtyText = moneyText;

/** 成本/均价 wire 出口：canonical 四位小数文本（"1.2345"），契约 costDtoSchema 按此校验 */
export function costText(v: DecInput): string {
  return round4(v).toFixed(4);
}

// ---------------------------------------------------------------------------
// 整数分桥（全模块唯一 number 出口，FIFO 核销专用）
// ---------------------------------------------------------------------------

/**
 * 转整数分（9.10 "FIFO 例外"：整数精确比较/累加的内部域，不经 wire）。
 * 先 round2 归一到分再 ×100——decimal(12,2) 位宽的分值最大约 1e12，
 * 是 2^53 内的精确整数，number 承载无浮点风险；isInteger 断言 + 安全整数护栏兜底。
 */
export function toCents(v: DecInput): number {
  const cents = round2(v).times(100);
  const n = cents.toNumber();
  if (!cents.isInteger() || !Number.isSafeInteger(n)) {
    throw new MoneyError(`金额超出可安全换算范围: ${describe(v)}`, 'MONEY_OUT_OF_RANGE');
  }
  return n;
}

/** 整数分 → Decimal（两位小数，含 -0 归一）；非安全整数输入抛 MoneyError */
export function fromCents(cents: number): Decimal {
  if (!Number.isSafeInteger(cents)) throw new MoneyError(`非法分值: ${cents}`);
  return centsToDecimal(BigInt(cents));
}

/** BigInt 分值 → Decimal 两位小数（fromCents 与 allocate 共用核心；÷100 恒可整除，精确无舍入） */
function centsToDecimal(cents: bigint): Decimal {
  return norm(new MoneyDecimal(cents.toString()).div(100).toDecimalPlaces(2));
}

// ---------------------------------------------------------------------------
// 业务规则（折扣价 / 行金额）
// ---------------------------------------------------------------------------

/** 折扣率合法范围（0.01–100，百分比语义 100 = 无折扣）：唯一来源 = 契约包，
 *  与 discountRateSchema 校验共用（2026-09-05 消双轨）；rate 是 number 量纲（计算参数非计量值）。 */
export { MAX_DISCOUNT_RATE, MIN_DISCOUNT_RATE };

/**
 * 折扣价折算（M4 开单）：折扣价 = round2(单价 × 折扣率 / 100)，此为本链路唯一取整点。
 * 折扣率为百分比语义（80 = 8 折，100 = 无折扣）；rate 是 number，内部经 String(rate)
 * 按十进制语义精确计算（杜绝 double 全值参与运算污染半入边界）。
 * 结果超值域（如护栏边缘再打高价折扣）抛 MoneyError。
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

/**
 * 行金额：round2(单价 × 数量)，唯一取整点（9.10 底线 3）。
 * 数量支持两位小数（0.5kg）；结果含值域护栏与 -0 归一。
 */
export function lineAmount(unitPrice: DecInput, qty: DecInput): Decimal {
  return round2(mul(dec(unitPrice), dec(qty)));
}

// ---------------------------------------------------------------------------
// 分摊（最大余数法，BigInt 精确整数分）
// ---------------------------------------------------------------------------

/**
 * 最大余数法分摊（9.10）：把 total（round2 归一、非负）按 weights 比例拆成 n 份，
 * 每份向下取到分，尾差按理论值小数部分降序逐份 +0.01 分完。
 * 保证 Σ结果 ≡ round2(total)，一分不差；权重可为 0（得 0 份）；
 * 总额为负/权重为空/权重之和 ≤ 0 抛错（权重允许个别为负，只要总和为正，floor 语义精确处理）。
 *
 * 内部全程 BigInt 精确整数分（零 number、零 precision 近似）：
 * 权重统一 ×10^k（k = 最大小数位）升为整数，理论份额 W_i×T/S 的整除商与余数
 * 直接给出 floor 与"小数部分"——分母同为 S > 0，比较余数分子即比较小数部分。
 * 数学上 remainder = T − Σfloor 恒在 [0, n)，越界即内部不变量破坏，断言失败 fail-fast。
 *
 * 精确性由两条约束共同保证：权重受 guard2 位宽约束（金额/数量量纲 decimal(12,2)）、
 * 小数位 ≤ 30 位——放大后有效位 ≤ 40 < 引擎精度 50，升整数过程零舍入。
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
