import Decimal from 'decimal.js';
import { MAX_MONEY_2 as WIRE_MAX_MONEY_2, MAX_MONEY_4 as WIRE_MAX_MONEY_4 } from '@butler/api-contracts';

/**
 * 金额计算唯一入口（AGENTS 9.10 钱相关设计）：
 * 一切钱的算术只出现在本模块，业务代码禁止散写 qty * price。
 *
 * - Decimal.clone 隔离配置：precision 50 保证中间乘除不被静默舍入，
 *   不污染进程内其他 decimal.js 使用方；half-up（四舍五入，商业口径）
 * - 输入收口 dec()：接受 Decimal/string/number；number 先转 string 再进 Decimal
 *   （(27.7).toString() = "27.7" 按用户输入的十进制语义精确计算，杜绝
 *   new Decimal(27.7) = 27.7000...0284 的双精度尾数污染半入边界）
 * - 舍入时机由调用方决定：行金额 round2（唯一取整点），成本/均价 round4
 * - 所有出口：-0 归一为 0、值域护栏校验，非法输入 fail-fast 抛 MoneyError
 *   （服务层捕获后转 BizException(ERR.MONEY.*)，绝不漏成 500，也不产出 NaN/Infinity）
 * - wire 出口（9.10 string 模式）：响应组装一律经 moneyText/qtyText/costText 输出
 *   canonical 固定位数文本，禁止散写 Number(x)/toFixed(x)——契约 DTO 工厂按此强校验
 */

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

// 值域护栏 = DB 位宽上限：decimal(12,2) 最大 9999999999.99；decimal(12,4) 最大 999999.9999。
// 上限常量唯一来源 = api-contracts（铁律 4，canonical 文本）；decimal.js 对 ≥1e21 的 toString
// 会输出指数形式，位宽护栏同时保证输出永为普通十进制文本
export const MAX_MONEY_2 = new Decimal(WIRE_MAX_MONEY_2);
export const MAX_MONEY_4 = new Decimal(WIRE_MAX_MONEY_4);

const MoneyDecimal = Decimal.clone({ precision: 50, rounding: Decimal.ROUND_HALF_UP });

export type DecInput = Decimal | number | string;

/** 任意输入收口为 Decimal；number 经 toString 语义转换，非法值抛 MoneyError */
export function dec(v: DecInput): Decimal {
  if (v instanceof Decimal) return v;
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) throw new MoneyError(`非法金额: ${v}`);
    return new MoneyDecimal(v.toString());
  }
  try {
    return new MoneyDecimal(v);
  } catch {
    throw new MoneyError(`非法金额: ${v}`);
  }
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

/** 金额舍入：half-up 到 2 位（DB decimal(12,2)），含值域护栏与 -0 归一 */
export function round2(v: DecInput): Decimal {
  return guard2(dec(v).toDecimalPlaces(2, Decimal.ROUND_HALF_UP));
}

/** 成本/均价舍入：half-up 到 4 位（DB decimal(12,4)） */
export function round4(v: DecInput): Decimal {
  return guard4(dec(v).toDecimalPlaces(4, Decimal.ROUND_HALF_UP));
}

/**
 * 金额 wire 出口（9.10 string 模式）：canonical 两位小数文本（"12.30"）。
 * 响应组装唯一出口——契约 moneyDtoSchema 按此形态强校验，禁止散写 Number(x)。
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

/**
 * 转整数分（FIFO 核销等需要整数精确比较/累加的场景）。
 * 先 round2 归一到分，再乘 100；结果超出 number 安全整数抛 MoneyError。
 * decimal(12,2) 位宽的分值最大约 1e12，远在 2^53 之内。
 */
export function toCents(v: DecInput): number {
  const n = round2(v).times(100).toNumber();
  if (!Number.isSafeInteger(n)) {
    throw new MoneyError(`金额超出可安全换算范围: ${String(v)}`, 'MONEY_OUT_OF_RANGE');
  }
  return n;
}

/** 整数分转回 Decimal（两位小数，含 -0 归一）；非安全整数输入抛 MoneyError */
export function fromCents(cents: number): Decimal {
  if (!Number.isSafeInteger(cents)) throw new MoneyError(`非法分值: ${cents}`);
  return norm(new MoneyDecimal(cents).div(100).toDecimalPlaces(2));
}

/** 折扣率合法范围：百分比语义（100 = 无折扣），0.01–100；免费（0）与负折扣不合法 */
export const MIN_DISCOUNT_RATE = 0.01;
export const MAX_DISCOUNT_RATE = 100;

/**
 * 折扣价折算（M4 开单）：折扣价 = round2(单价 × 折扣率 / 100)，此为本链路唯一取整点。
 * 折扣率为百分比语义（80 = 8 折，100 = 无折扣）；rate 是 number，内部经 String(rate)
 * 按十进制语义精确计算。结果超值域（如护栏边缘再打高价折扣）抛 MoneyError。
 */
export function applyDiscountRate(unitPrice: DecInput, ratePercent: number): Decimal {
  if (typeof ratePercent !== 'number' || !Number.isFinite(ratePercent)) {
    throw new MoneyError(`非法折扣率: ${String(ratePercent)}`);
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

/**
 * 最大余数法分摊（9.10）：把 total（两位小数、非负）按 weights 比例拆成 n 份，
 * 每份向下取到分，尾差按理论值小数部分降序逐份 +0.01 分完。
 * 保证 Σ结果 ≡ round2(total)。权重可为 0（得 0 份）；总额为负/权重和非正抛错。
 * 权重接受 DecInput（string 模式下行金额以 canonical 文本直接作权重）。
 */
export function allocate(total: DecInput, weights: DecInput[]): Decimal[] {
  const t = round2(dec(total));
  if (t.isNegative()) throw new MoneyError(`分摊总额不能为负: ${t.toFixed(2)}`);
  if (weights.length === 0) throw new MoneyError('分摊权重不能为空');
  const wSum = weights.reduce<Decimal>((acc, w) => acc.plus(dec(w)), new MoneyDecimal(0));
  if (!wSum.gt(0)) throw new MoneyError(`分摊权重之和须为正: ${wSum.toFixed()}`);

  // 以"分"为整数单位运算；12,2 位宽的 cents 最大约 1e12，在 number 安全整数内
  const totalCents = Number(t.times(100));
  const floors: number[] = [];
  const fracs: Array<{ i: number; frac: Decimal }> = [];
  let flooredSum = 0;
  weights.forEach((weight, i) => {
    const w = dec(weight);
    const exact =
      w.isZero() || totalCents === 0
        ? new MoneyDecimal(0)
        : w.div(wSum).times(totalCents);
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
  return floors.map((c) => norm(new MoneyDecimal(c).div(100).toDecimalPlaces(2)));
}
