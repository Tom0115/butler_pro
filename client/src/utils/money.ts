import type { Decimal } from 'decimal.js';
import {
  DISCOUNT_RATE_DEFAULT_TEXT,
  DISCOUNT_RATE_MIN_TEXT,
  MONEY_MAX_TEXT,
  isMoneyError,
} from '@butler/api-contracts';
import {
  MoneyDecimal,
  dec as kernelDec,
  discountPrice,
  discountRateOf as kernelDiscountRateOf,
  exactRate,
  invoiceReference as kernelInvoiceReference,
  lineAmount,
  splitOrderDiscount as kernelSplitOrderDiscount,
  taxOf,
} from '@butler/money-kernel';

// ---------------------------------------------------------------------------
// 前端金额展示适配层（宽容入参）：预览合计/行金额/折扣价必须与服务端
// half-up 规则完全一致，保证"预览 = 落库"。一切金额算术经本模块，
// 页面禁止散写 Math.round(v * 100) / 100。
//
// 计算内核唯一来源 = @butler/money-kernel：MoneyDecimal 共享隔离实例（precision 50 + half-up）
// 锁定舍入口径，入参归一复用内核 dec——与服务端算术的差异只剩"入参宽容度"这一层有意设计
// （本层面向展示，非法/空输入归 0 而非 fail-fast）。
//
// backend.md string 模式：wire 上金额/数量均为 canonical 两位小数文本（"12.30"），
// 本模块出口与之一致（toFixed 文本）；页面状态一律存文本，比较用 cmpMoney。
//
// - number 输入按十进制语义精确计算
// - 经 MoneyDecimal 而非自行 clone 的实例：内核改舍入配置时本层自动跟随
// ---------------------------------------------------------------------------

// 开票参考公式：页面经本层消费，禁止直引内核（structure.md 60）
export function invoiceReference(
  items: ReadonlyArray<{ amount: MoneyInput; taxAmount: MoneyInput; taxRate: string }>,
  discount: MoneyInput,
): { net: string; tax: string; gross: string; lines: Array<{ net: string; tax: string; gross: string }> } {
  return kernelInvoiceReference(
    items.map((item) => ({
      netAmount: nonNegativeText(item.amount),
      taxAmount: nonNegativeText(item.taxAmount),
      taxRate: canonicalRateText(item.taxRate),
    })),
    nonNegativeText(discount),
  );
}

export function splitOrderDiscountText(
  gross: MoneyInput,
  discount: MoneyInput,
): { gross: string; discount: string; net: string } {
  return kernelSplitOrderDiscount(nonNegativeText(gross), nonNegativeText(discount));
}

function nonNegativeText(v: MoneyInput): string {
  const text = moneyText(v);
  if (cmpMoney(text, '0') < 0) return '0.00';
  return cmpMoney(text, MONEY_MAX_TEXT) > 0 ? MONEY_MAX_TEXT : text;
}

function canonicalRateText(rate: string): string {
  try {
    return exactRate(rate);
  } catch (error) {
    if (isMoneyError(error)) return '0.00';
    throw error;
  }
}

export type MoneyInput = Decimal | number | string | null | undefined;

function dec(v: MoneyInput): Decimal {
  return tryDec(v) ?? new MoneyDecimal(0);
}

// 入参归一（本层是"宽容适配层"：非法/空输入归 0，不 fail-fast）。
// 字符串/Decimal 归一交给内核 dec（外部 Decimal 实例按 constructor 重建，防低精度实例污染）；
// number 是展示层专属入参，内核禁止，这里按有限数直接构造。
function tryDec(v: MoneyInput): Decimal | null {
  if (typeof v === 'number') return Number.isFinite(v) ? new MoneyDecimal(v) : null;
  if (v == null) return null;
  try {
    return kernelDec(v);
  } catch {
    return null;
  }
}

// -0 归一
function norm(d: Decimal): Decimal {
  return d.isZero() ? new MoneyDecimal(0) : d;
}

function quantizeText(d: Decimal): string {
  return norm(d.toDecimalPlaces(2, MoneyDecimal.ROUND_HALF_UP)).toFixed(2);
}

// canonical 两位小数文本（half-up），与服务端 moneyText 同规则
export function moneyText(v: MoneyInput): string {
  return quantizeText(dec(v));
}

export function tryMoneyText(v: MoneyInput): string | null {
  const d = tryDec(v);
  return d == null ? null : quantizeText(d);
}

const RATE_INPUT_PATTERN = /^-?\d+(\.\d+)?$/;

function parseRateInput(v: unknown): Decimal | null {
  const t = typeof v === 'string' ? v.trim() : v == null ? '' : String(v);
  if (t === '' || !RATE_INPUT_PATTERN.test(t)) return null;
  return new MoneyDecimal(t).toDecimalPlaces(2, MoneyDecimal.ROUND_HALF_UP);
}

export function normalizeRateInput(raw: string): string | null {
  const d = parseRateInput(raw);
  return d == null ? null : d.toFixed(2);
}

export function clampRateText(v: unknown, min: string, max: string, fallback: string): string {
  const d = parseRateInput(v);
  if (d == null) return fallback;
  if (d.lt(min)) return min;
  if (d.gt(max)) return max;
  return d.toFixed(2);
}

// 行金额 = round2(单价 × 数量)（与内核 lineAmount 同规则，唯一取整点）
export function lineAmountText(unitPrice: MoneyInput, qty: MoneyInput): string {
  return lineAmount(dec(unitPrice), dec(qty));
}

// 合计 = Σ行（Decimal 连加后一次性 half-up，与内核 add 同规则）
export function sumText(...vals: MoneyInput[]): string {
  const total = vals.reduce<Decimal>((acc, v) => acc.plus(dec(v)), new MoneyDecimal(0));
  return moneyText(total);
}

// 差值 a − b，canonical 文本（差额类派生：抹零反算、余额变动等）
export function subText(a: MoneyInput, b: MoneyInput): string {
  return moneyText(dec(a).minus(dec(b)));
}

// 尾数 a mod b，canonical 文本（抹零"去掉零头"用：b = 0.1 抹到角 / 1 抹到元；非负）
export function modText(a: MoneyInput, b: MoneyInput): string {
  const dv = dec(b);
  // 除数 0 视为"不抹零"→ 返回 0.00（调用方随后做减法，等于不减）。
  // 注：这里返回 0 而非原值 a，因为本函数语义是"零头"——零头为 0 即不抹。
  if (dv.isZero()) return moneyText(0);
  return moneyText(dec(a).mod(dv.abs()));
}

// 按占比折算单价 = price × numerator ÷ denominator，两位 half-up（退货默认价：
// 原单价 × 净额/折前合计，整单优惠按比例摊到退回行；denominator ≤ 0 原价返回）
export function ratioPriceText(price: MoneyInput, numerator: MoneyInput, denominator: MoneyInput): string {
  const den = dec(denominator);
  if (den.lte(0)) return moneyText(price);
  return moneyText(dec(price).times(dec(numerator)).div(den));
}

// 折扣价 = round2(单价 × 折扣率 / 100)（与内核 discountPrice 同规则；率入参 canonical 文本，
// 展示层非法/越界归 0 不 fail-fast）
export function discountPriceText(unitPrice: MoneyInput, rate: string): string {
  try {
    return discountPrice(dec(unitPrice), rate);
  } catch {
    return moneyText(0);
  }
}

// 行税额 = round2(不含税金额 × 税率 / 100)（与内核 taxOf 同规则；价外税计入应收——
// 应收 = Σ行(金额 + 税额) − 优惠）。展示层非法/越界率归 0 而非 fail-fast（面向预览），
// 与内核 0–100 域检对齐。
export function taxText(amount: MoneyInput, rate: string): string {
  try {
    return taxOf(dec(amount), rate);
  } catch {
    return moneyText(0);
  }
}

export function discountRateOf(listPrice: MoneyInput, discountedPrice: MoneyInput): string {
  const lp = dec(listPrice);
  const dp = dec(discountedPrice);
  if (lp.lte(0)) return DISCOUNT_RATE_DEFAULT_TEXT;
  if (dp.lt(0)) return DISCOUNT_RATE_MIN_TEXT;
  return kernelDiscountRateOf(lp, dp);
}

// 精确比较（−1/0/1）：金额/数量大小判断唯一入口，禁止文本直接比较或 Number() 后比较
export function cmpMoney(a: MoneyInput, b: MoneyInput): -1 | 0 | 1 {
  return dec(a).cmp(dec(b)) as -1 | 0 | 1;
}
