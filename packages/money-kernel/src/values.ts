import type { Decimal } from 'decimal.js';
import { dec, normZero, ROUNDING, MoneyDecimal, type DecInput } from './decimal.js';
import { MoneyError } from './errors.js';
import {
  MONEY_MAX_TEXT,
  MONEY_SCALE,
  QUANTITY_MAX_TEXT,
  QUANTITY_SCALE,
  RATE_MAX_TEXT,
  RATE_MIN_TEXT,
  RATE_SCALE,
} from './constants.js';

// 校验小数位不超过指定位数，超出抛 SCALE_EXCEEDED（不静默舍入）
function toScale(value: DecInput, scale: number): Decimal {
  const d = dec(value);
  if (d.decimalPlaces() > scale) {
    throw new MoneyError(
      'SCALE_EXCEEDED',
      '小数位过多（最多 ' + scale + ' 位，实际 ' + d.decimalPlaces() + ' 位）: ' + d.toFixed(),
      { scale },
    );
  }
  return d;
}

// 零归一后校验绝对值不超上界，超出抛 OUT_OF_RANGE
function guardMax(value: Decimal, max: string, label: string): Decimal {
  const v = normZero(value);
  if (v.abs().gt(max)) {
    throw new MoneyError('OUT_OF_RANGE', label + '超出允许范围: ' + v.toFixed(), { max });
  }
  return v;
}

// 按指定位数输出 canonical 定点文本（如 2 位 → "12.30"）
function text2(value: Decimal, scale: number): string {
  return value.toFixed(scale);
}

// 严格文本化核心：≤scale 位小数 + 绝对值 ≤max，不静默舍入（各域公开函数按本域 spec 调用）
function exactOf(value: DecInput, scale: number, max: string, label: string): string {
  return text2(guardMax(toScale(value, scale), max, label), scale);
}

// 舍入文本化核心：half-up 到 scale 位，经 guardMax 归一负零并校绝对值 ≤max
function roundOf(value: DecInput, scale: number, max: string, label: string): string {
  const rounded = dec(value).toDecimalPlaces(scale, ROUNDING);
  return text2(guardMax(rounded, max, label), scale);
}

// 求和文本化核心：逐项先经 canonicalize 校验再精确相加，总量再校量级
function sumOf(
  values: readonly DecInput[],
  canonicalize: (value: DecInput) => string,
  scale: number,
  max: string,
  label: string,
): string {
  const total = values.reduce<Decimal>((acc, v) => acc.plus(dec(canonicalize(v))), new MoneyDecimal(0));
  return text2(guardMax(total, max, label), scale);
}

// 金额严格文本化：校验 ≤2 位小数与 decimal(12,2) 量级后输出 canonical 两位文本，拒静默舍入（落库/外发用）
export function exactMoney(value: DecInput): string {
  return exactOf(value, MONEY_SCALE, MONEY_MAX_TEXT, '金额');
}

// 可空金额严格文本化：null 直通 null，非空与 exactMoney 同口径（可空列出口专用，不收 undefined）
export function exactMoneyNullable(value: DecInput | null): string | null {
  return value === null ? null : exactMoney(value);
}

// 金额舍入文本化：half-up 量化到两位再校验量级（公式结果专用）
export function roundMoney(value: DecInput): string {
  return roundOf(value, MONEY_SCALE, MONEY_MAX_TEXT, '金额');
}

// 数量严格文本化：允许负值（库存/流水），校验 ≤2 位与量级后输出 canonical 两位文本
export function exactQuantity(value: DecInput): string {
  return exactOf(value, QUANTITY_SCALE, QUANTITY_MAX_TEXT, '数量');
}

// 可空数量严格文本化：null 直通 null，非空与 exactQuantity 同口径（可空列出口专用，不收 undefined）
export function exactQuantityNullable(value: DecInput | null): string | null {
  return value === null ? null : exactQuantity(value);
}

// 率严格文本化（率的唯一校验入口）：校验 ≤2 位小数与 0–100 值域后输出 canonical 两位百分数文本，label 只决定越界报错文案
export function exactRate(value: DecInput, label = '率'): string {
  const v = normZero(toScale(value, RATE_SCALE));
  if (v.lt(RATE_MIN_TEXT) || v.gt(RATE_MAX_TEXT)) {
    throw new MoneyError('RATE_OUT_OF_RANGE', label + '须在 0–100 之间: ' + v.toFixed(), {
      rate: v.toFixed(),
    });
  }
  return text2(v, RATE_SCALE);
}

// 数量舍入文本化：half-up 两位再校量级，允许负值
export function roundQuantity(value: DecInput): string {
  return roundOf(value, QUANTITY_SCALE, QUANTITY_MAX_TEXT, '数量');
}

// 金额求和：逐项先经 exactMoney 校验再精确相加，出口 canonical 两位文本
export function sumMoney(values: readonly DecInput[]): string {
  return sumOf(values, exactMoney, MONEY_SCALE, MONEY_MAX_TEXT, '金额');
}

// 数量求和：逐项先经 exactQuantity 校验再精确相加，允许负值
export function sumQuantity(values: readonly DecInput[]): string {
  return sumOf(values, exactQuantity, QUANTITY_SCALE, QUANTITY_MAX_TEXT, '数量');
}

// 数量取负：冲正反向流水专用，经 exactQuantity 归一 -0 并输出 canonical 文本
export function negateQuantity(value: DecInput): string {
  return exactQuantity(dec(value).negated());
}

// 金额差值 a − b：half-up 两位文本（差额类派生：抹零反算、余额变动）
export function subMoney(a: DecInput, b: DecInput): string {
  return roundMoney(dec(a).minus(dec(b)));
}

// 精确序比较：返回 -1/0/1（数值比较与 scale 无关），金额/数量共用的域中立原语，禁止文本直接比较或转 number 后比较
export function cmpDecimal(a: DecInput, b: DecInput): -1 | 0 | 1 {
  return dec(a).cmp(dec(b)) as -1 | 0 | 1;
}

// 精确等值比较：按数值而非文本比较（"3" 与 "3.00" 相等），与 scale 无关，金额/数量两域共用的域中立原语（cmpDecimal 的布尔镜像）
export function equalsDecimal(a: DecInput, b: DecInput): boolean {
  return dec(a).equals(dec(b));
}

// 值是否小于零（值语义：'-0' 为零不判负，调用方无需预归一）
export function isNegDecimal(value: DecInput): boolean {
  return dec(value).lt(0);
}

// 值是否为零（值语义：'-0.00' 为零，调用方无需预归一；非法文本抛 MoneyError 与 dec 同口径）
export function isZeroDecimal(value: DecInput): boolean {
  return dec(value).isZero();
}

