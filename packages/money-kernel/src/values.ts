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

// 值域描述符：一类量的位数 / 绝对值上界 / 报错文案三件套（数值唯一事实源在 constants.ts，此处只做域绑定）
interface ValueDomain {
  readonly scale: number;
  readonly max: string;
  readonly label: string;
}

const MONEY_DOMAIN: ValueDomain = { scale: MONEY_SCALE, max: MONEY_MAX_TEXT, label: '金额' };
const QUANTITY_DOMAIN: ValueDomain = { scale: QUANTITY_SCALE, max: QUANTITY_MAX_TEXT, label: '数量' };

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
function fixedText(value: Decimal, scale: number): string {
  return value.toFixed(scale);
}

// 严格文本化：≤scale 位 + 绝对值 ≤max，不静默舍入（落库/外发域门的公共核）
function exactOf(domain: ValueDomain, value: DecInput): string {
  return fixedText(guardMax(toScale(value, domain.scale), domain.max, domain.label), domain.scale);
}

// 舍入文本化：half-up 到 scale 位，经 guardMax 归一负零并校绝对值 ≤max（公式结果专用）
function roundOf(domain: ValueDomain, value: DecInput): string {
  return fixedText(
    guardMax(dec(value).toDecimalPlaces(domain.scale, ROUNDING), domain.max, domain.label),
    domain.scale,
  );
}

// 可空严格文本化：null 直通 null，非空与严格门同口径（可空列出口专用，不收 undefined）
function exactNullable(domain: ValueDomain, value: DecInput | null): string | null {
  return value === null ? null : exactOf(domain, value);
}

// 求和文本化：逐项先经严格门校验再精确相加，总量再校量级
function sumOf(domain: ValueDomain, values: readonly DecInput[]): string {
  const total = values.reduce<Decimal>(
    (acc, v) => acc.plus(exactOf(domain, v)),
    new MoneyDecimal(0),
  );
  return fixedText(guardMax(total, domain.max, domain.label), domain.scale);
}

// 拒负守卫：负值抛 NEGATIVE_NOT_ALLOWED（label 进文案、field 进错误上下文），严格/容错两族非负门的公共尾段；shown 为调用方侧的展示字形（容错门全位、严格门 canonical 两位）
function rejectNegative(value: Decimal, shown: string, label: string, field: string): Decimal {
  if (value.lt(0)) {
    throw new MoneyError('NEGATIVE_NOT_ALLOWED', `${label}不能为负: ${shown}`, { [field]: shown });
  }
  return value;
}

// 非负值容错门：dec 归一（负零转正零）后拒负，Decimal 出口供公式继续计算（录入联动类公式入参闸门）
export function nonNegativeOf(value: DecInput, label: string, field: string): Decimal {
  const d = normZero(dec(value));
  return rejectNegative(d, d.toFixed(), label, field);
}

// 非负金额门：exactMoney 严格校验（≤2 位 + 量级）后拒负，canonical 文本出口（非负金额入参与单据级派生的唯一入口）
export function nonNegativeMoney(value: DecInput, label: string, field: string): string {
  const text = exactMoney(value);
  rejectNegative(dec(text), text, label, field);
  return text;
}

// 非负数量门：exactQuantity 严格校验后拒负，与 nonNegativeMoney 同构（库存阈值/期初等「量纲非负」入参专用）
export function nonNegativeQuantity(value: DecInput, label: string, field: string): string {
  const text = exactQuantity(value);
  rejectNegative(dec(text), text, label, field);
  return text;
}

// 金额严格文本化：校验 ≤2 位小数与 decimal(12,2) 量级后输出 canonical 两位文本，拒静默舍入（落库/外发用）
export function exactMoney(value: DecInput): string {
  return exactOf(MONEY_DOMAIN, value);
}

// 可空金额严格文本化：null 直通 null，非空与 exactMoney 同口径（可空列出口专用，不收 undefined）
export function exactMoneyNullable(value: DecInput | null): string | null {
  return exactNullable(MONEY_DOMAIN, value);
}

// 金额舍入文本化：half-up 量化到两位再校验量级（公式结果专用）
export function roundMoney(value: DecInput): string {
  return roundOf(MONEY_DOMAIN, value);
}

// 数量严格文本化：允许负值（库存/流水），校验 ≤2 位与量级后输出 canonical 两位文本
export function exactQuantity(value: DecInput): string {
  return exactOf(QUANTITY_DOMAIN, value);
}

// 可空数量严格文本化：null 直通 null，非空与 exactQuantity 同口径（可空列出口专用，不收 undefined）
export function exactQuantityNullable(value: DecInput | null): string | null {
  return exactNullable(QUANTITY_DOMAIN, value);
}

// 率严格文本化（率的唯一校验入口）：校验 ≤2 位小数与 0–100 值域后输出 canonical 两位百分数文本，label 只决定越界报错文案
export function exactRate(value: DecInput, label = '率'): string {
  const v = normZero(toScale(value, RATE_SCALE));
  if (v.lt(RATE_MIN_TEXT) || v.gt(RATE_MAX_TEXT)) {
    throw new MoneyError('RATE_OUT_OF_RANGE', label + '须在 0–100 之间: ' + v.toFixed(), {
      rate: v.toFixed(),
    });
  }
  return fixedText(v, RATE_SCALE);
}

// 金额求和：逐项先经 exactMoney 校验再精确相加，出口 canonical 两位文本
export function sumMoney(values: readonly DecInput[]): string {
  return sumOf(MONEY_DOMAIN, values);
}

// 数量求和：逐项先经 exactQuantity 校验再精确相加，允许负值
export function sumQuantity(values: readonly DecInput[]): string {
  return sumOf(QUANTITY_DOMAIN, values);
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
