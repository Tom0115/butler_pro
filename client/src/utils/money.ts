import Decimal from 'decimal.js';

/**
 * 前端金额计算统一入口（与服务端 server/src/common/utils/money.ts 同口径）：
 * 预览合计/行金额/折扣价必须与服务端 half-up 规则完全一致，保证"预览 = 落库"。
 * 一切金额算术经本模块，页面禁止散写 Math.round(v * 100) / 100。
 *
 * - Decimal.clone 隔离配置：half-up（四舍五入，商业口径）
 * - number 输入经 toString 进 Decimal，按十进制语义精确计算
 */

const MoneyDecimal = Decimal.clone({ precision: 50, rounding: Decimal.ROUND_HALF_UP });

export type MoneyInput = Decimal | number | string | null | undefined;

function dec(v: MoneyInput): Decimal {
  if (v instanceof Decimal) return v;
  if (v == null) return new MoneyDecimal(0);
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) return new MoneyDecimal(0);
    return new MoneyDecimal(v.toString());
  }
  try {
    return new MoneyDecimal(v);
  } catch {
    return new MoneyDecimal(0);
  }
}

/** -0 归一 */
function norm(d: Decimal): Decimal {
  return d.isZero() ? new MoneyDecimal(0) : d;
}

/** 金额舍入：half-up 到 2 位（与服务端 round2 同规则），返回 number */
export function round2(v: MoneyInput): number {
  return norm(dec(v).toDecimalPlaces(2, Decimal.ROUND_HALF_UP)).toNumber();
}

/** 行金额 = round2(单价 × 数量)（与服务端 lineAmount 同规则，唯一取整点） */
export function lineAmount(unitPrice: MoneyInput, qty: MoneyInput): number {
  return round2(dec(unitPrice).times(dec(qty)));
}

/** 合计 = Σ行（Decimal 连加后一次性 half-up，与服务端 add 同规则） */
export function sumAmounts(...vals: MoneyInput[]): number {
  const total = vals.reduce<Decimal>((acc, v) => acc.plus(dec(v)), new MoneyDecimal(0));
  return norm(total.toDecimalPlaces(2, Decimal.ROUND_HALF_UP)).toNumber();
}

/** 折扣价 = round2(单价 × 折扣率 / 100)（与服务端 applyDiscountRate 同规则） */
export function applyDiscountRate(unitPrice: MoneyInput, ratePercent: number): number {
  if (!Number.isFinite(ratePercent)) return round2(unitPrice);
  return round2(dec(unitPrice).times(String(ratePercent)).div(100));
}
