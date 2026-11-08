import { Decimal } from 'decimal.js';
import { MAX_MONEY_2, MAX_MONEY_4, type MoneyScale } from './constants.js';
import { isMoneyTextShape } from './shape.js';
import { MoneyError } from './money-error.js';

// ---------------------------------------------------------------------------
// 金额计算引擎（唯一算术入口，前后端共用）
// - 运算层：Decimal（任意精度），不混用 number
// - 传输层：string canonical（"12.30"），由 moneyText/costText 出口
// - number 全域禁入（类型 + 运行时双保险），整数分桥（toCents/fromCents）除外
// - 舍入：half-up 商业口径，round2（金额）/ round4（成本）为唯一取整点
// - MoneyDecimal 是共享隔离实例（precision 50，half-up）：端上展示适配层必须复用
//   本实例，禁止自行 Decimal.clone，否则舍入口径即漂移
// - 错误：fail-fast → MoneyError（server 全局异常过滤器协议化为 ERR.MONEY 叶子值）
// ---------------------------------------------------------------------------

// Decimal 隔离实例（precision 50，half-up），不污染全局；导出供前端展示适配层共用
export const MoneyDecimal = Decimal.clone({ precision: 50, rounding: Decimal.ROUND_HALF_UP });

// 值域上限（唯一来源 = constants 的 canonical 文本；仅内核内部护栏使用）
const MAX_2 = new MoneyDecimal(MAX_MONEY_2);
const MAX_4 = new MoneyDecimal(MAX_MONEY_4);

export type DecInput = string | Decimal;

// 输入的稳定描述（错误消息用；不参与任何金额运算）
// Decimal 实例走 toString——Object.prototype.toString 会得到 "[object Decimal]"，
// 错误信息里看不到具体值（排查时最需要的就是那个值）。
export function describe(v: unknown): string {
  if (Decimal.isDecimal(v)) {
    const d = v as Decimal;
    try {
      return `Decimal(${d.toString()})`;
    } catch {
      return 'Decimal(<unprintable>)';
    }
  }
  return typeof v === 'object' && v !== null ? Object.prototype.toString.call(v) : String(v);
}

// 统一入口：任意输入 → Decimal
// - Decimal 放行（兼容 Prisma 等跨实例），但**必须归一为内核实例**
// - string 过 isMoneyTextShape(v, 4) 形态预检，再 new Decimal
// - 其他（number/null/undefined）fail-fast
//
// 为什么 Decimal 也要归一（2026-10-22 审计）：decimal.js 的 `times/div` 等运算，
// 结果精度取自**接收者实例的构造器配置**。Prisma 的 Decimal 是 decimal.js 默认实例
// （precision = 20）。若直接放行，`mul(prismaDecimal, x)` 就在 20 位有效数字上静默
// 舍入——实测 `mul(Prisma('9999999999.99'), '9999999999.99')` 得 99999999999800000000，
// 而 string 入参得 ...0000.0001。DB 读出的每个金额都是 Prisma.Decimal，这条路径一旦
// 引入 4 位成本或更大位宽就静默错分。归一后「precision 50 全程一致」才是结构保证，
// 而不是靠调用方恰好传 string。
export function dec(v: DecInput): Decimal {
  if (Decimal.isDecimal(v)) {
    // 本内核实例直接复用（绝大多数路径）。
    // 注意：decimal.js 的所有 clone 共享同一 prototype，`instanceof` 对任意 clone 都为 true，
    // 无法区分配置——必须比较 constructor（每个 clone 各自持有 precision/rounding）。
    const d = v as Decimal;
    if ((d.constructor as unknown) === MoneyDecimal) return d;
    // 外部实例（Prisma = precision 20）按十进制文本重建，避免继承低精度配置
    const text = d.toString();
    try {
      return new MoneyDecimal(text);
    } catch {
      throw new MoneyError(`非法金额: ${describe(v)}`);
    }
  }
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
export function guard2(d: Decimal): Decimal {
  const v = norm(d);
  if (v.abs().gt(MAX_2)) throw new MoneyError(`金额超出允许范围: ${v.toFixed()}`, 'MONEY_OUT_OF_RANGE');
  return v;
}

// 值域护栏（decimal(12,4)）：均价/成本用
export function guard4(d: Decimal): Decimal {
  const v = norm(d);
  if (v.abs().gt(MAX_4)) throw new MoneyError(`成本超出允许范围: ${v.toFixed()}`, 'MONEY_OUT_OF_RANGE');
  return v;
}

// 小数位护栏（2026-10-22 审计）：**只用在落库/外显出口**，不用于中间值。
// 为什么需要：guard2/guard4 只查量级，`add('1.2345','0')` 这种 4 位小数能一路静默通过，
// 最后交给 Postgres 的 decimal(12,2) 列**静默四舍五入**——账面上看不出任何异常，
// 但内存里算出来的值和真正落库的值已经不是同一个数。宁可在出口显式失败。
// 为什么不在 add/mul 里加：中间值本来就是高精度（优惠摊分、除法结果），在那里加会误伤。
function assertScaleAtMost(d: Decimal, scale: MoneyScale, label: string): void {
  if (d.decimalPlaces() > scale) {
    throw new MoneyError(
      `${label}小数位过多（最多 ${scale} 位，实际 ${d.decimalPlaces()} 位）: ${d.toFixed()}`,
    );
  }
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

// 落库/外显出口（2026-10-22 审计）：与 moneyText 同值，但**拒绝超过 2 位小数的入参**
// 而不是静默 round2。用在"这个值必须已经取整过"的地方（写入 DB decimal(12,2) 之前），
// 把「内存值和落库值悄悄不一致」变成显式错误。中间计算仍用 round2/mul 等。
export function moneyTextStrict(v: DecInput): string {
  const d = guard2(dec(v));
  assertScaleAtMost(d, 2, '金额');
  return d.toFixed(2);
}

// 同上，成本 4 位口径
export function costTextStrict(v: DecInput): string {
  const d = guard4(dec(v));
  assertScaleAtMost(d, 4, '成本');
  return d.toFixed(4);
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
export function centsToDecimal(cents: bigint): Decimal {
  return norm(new MoneyDecimal(cents.toString()).div(100).toDecimalPlaces(2));
}
