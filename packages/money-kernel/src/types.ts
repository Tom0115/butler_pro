import type { Decimal } from 'decimal.js';
import { dec, type DecInput } from './decimal.js';
import { MoneyError } from './errors.js';
import { MAX_RATE, MIN_RATE, MONEY_SPEC, QUANTITY_SPEC, RATE_SPEC, type DecimalSpec } from './constants.js';
import { assertFits, assertScaleWithin, guardMagnitude, quantize } from './numeric.js';
import { textOf } from './text.js';

const MONEY_BRAND = Symbol.for('@butler/money-kernel/Money');
const QUANTITY_BRAND = Symbol.for('@butler/money-kernel/Quantity');
const RATE_BRAND = Symbol.for('@butler/money-kernel/Rate');

// 基类 和 子类的方法都是同类型进行运算，跨类型的放在formula文件夹
export abstract class ScaledAmount<Brand extends string, Self extends ScaledAmount<Brand, Self>> {
  declare readonly __brand: Brand;
  protected readonly value: Decimal;

  protected constructor(value: Decimal) {
    this.value = value;
  }

  // 每个值类型自带一个 DB 数值描述符（位宽 + 量级都来自它）
  protected abstract get spec(): DecimalSpec;

  protected abstract create(value: Decimal): Self;

  // 加法：精确相加，量级按本类型 spec 护栏
  plus(other: Self): Self {
    return this.create(guardMagnitude(this.value.plus(other.value), this.spec));
  }

  // 减法：精确相减，可为负
  minus(other: Self): Self {
    return this.create(guardMagnitude(this.value.minus(other.value), this.spec));
  }

  // 取负：方向反转（冲正/红字）
  negated(): Self {
    return this.create(guardMagnitude(this.value.negated(), this.spec));
  }

  // 取绝对值
  abs(): Self {
    return this.create(guardMagnitude(this.value.abs(), this.spec));
  }

  // 比较：-1 / 0 / 1
  compare(other: Self): number {
    return this.value.comparedTo(other.value);
  }

  equals(other: Self): boolean {
    return this.value.equals(other.value);
  }

  isZero(): boolean {
    return this.value.isZero();
  }

  isNegative(): boolean {
    return this.value.isNegative();
  }

  // 计算访问器：返回内部 Decimal（计算用，禁止用于格式化输出）
  toDecimal(): Decimal {
    return this.value;
  }

  // 序列化唯一出口：按本类型 spec.scale 输出 canonical 文本
  toWire(): string {
    return textOf(this.value, this.spec);
  }

  // JSON 序列化输出 canonical 文本，避免暴露内部结构
  toJSON(): string {
    return this.toWire();
  }
}

// 金额：decimal(12,2)
export class Money extends ScaledAmount<'money', Money> {
  static [Symbol.hasInstance](value: unknown): boolean {
    return typeof value === 'object' && value !== null && (value as Record<symbol, unknown>)[MONEY_BRAND] === true;
  }

  private constructor(value: Decimal) {
    super(value);
    Object.defineProperty(this, MONEY_BRAND, { value: true, enumerable: false, configurable: false });
    Object.freeze(this);
  }

  // 严格构造：小数位超 2 位或超量级都报错，不静默舍入
  static from(value: DecInput): Money {
    return new Money(assertFits(dec(value), MONEY_SPEC));
  }

  // 显式舍入构造：half-up 量化到 2 位（公式结果专用）
  static round(value: DecInput): Money {
    return new Money(quantize(value, MONEY_SPEC));
  }

  static zero(): Money {
    return new Money(quantize('0', MONEY_SPEC));
  }

  // 合计：空数组返回 0，逐项精确相加
  static sum(items: readonly Money[]): Money {
    return items.reduce<Money>((acc, item) => acc.plus(item), Money.zero());
  }

  protected get spec(): DecimalSpec {
    return MONEY_SPEC;
  }

  protected create(value: Decimal): Money {
    return new Money(value);
  }
}

// 数量：decimal(12,2)，与金额量纲隔离
export class Quantity extends ScaledAmount<'quantity', Quantity> {
  static [Symbol.hasInstance](value: unknown): boolean {
    return typeof value === 'object' && value !== null && (value as Record<symbol, unknown>)[QUANTITY_BRAND] === true;
  }

  private constructor(value: Decimal) {
    super(value);
    Object.defineProperty(this, QUANTITY_BRAND, { value: true, enumerable: false, configurable: false });
    Object.freeze(this);
  }

  static from(value: DecInput): Quantity {
    return new Quantity(assertFits(dec(value), QUANTITY_SPEC));
  }

  static round(value: DecInput): Quantity {
    return new Quantity(quantize(value, QUANTITY_SPEC));
  }

  static zero(): Quantity {
    return new Quantity(quantize('0', QUANTITY_SPEC));
  }

  static sum(items: readonly Quantity[]): Quantity {
    return items.reduce<Quantity>((acc, item) => acc.plus(item), Quantity.zero());
  }

  protected get spec(): DecimalSpec {
    return QUANTITY_SPEC;
  }

  protected create(value: Decimal): Quantity {
    return new Quantity(value);
  }
}

// 内部存的是百分数，也就是百分比%
export class Rate {
  private readonly percentValue: Decimal;

  static [Symbol.hasInstance](value: unknown): boolean {
    return typeof value === 'object' && value !== null && (value as Record<symbol, unknown>)[RATE_BRAND] === true;
  }

  private constructor(value: Decimal) {
    this.percentValue = value;
    Object.defineProperty(this, RATE_BRAND, { value: true, enumerable: false, configurable: false });
    Object.freeze(this);
  }

  // 按百分数构造：位宽按 RATE_SPEC，值域 0–100 另判
  static percent(value: DecInput): Rate {
    const d = assertScaleWithin(dec(value), RATE_SPEC);
    // lt：小于
    if (d.lt(MIN_RATE) || d.gt(MAX_RATE)) {
      throw new MoneyError(
        'RATE_OUT_OF_RANGE',
        '费率须在 ' + MIN_RATE + '–' + MAX_RATE + ' 之间: ' + d.toFixed(),
        { rate: d.toFixed(), min: MIN_RATE, max: MAX_RATE },
      );
    }
    return new Rate(d);
  }

  // 按比率构造
  static ratio(value: DecInput): Rate {
    return Rate.percent(dec(value).times(100));
  }

  // 百分数 -> 比率
  toRatio(): Decimal {
    return this.percentValue.div(100);
  }

  // 判等：百分数精确相等
  equals(other: Rate): boolean {
    return this.percentValue.equals(other.percentValue);
  }

  // 比较：-1 / 0 / 1
  compare(other: Rate): number {
    return this.percentValue.comparedTo(other.percentValue);
  }

  // 百分数 canonical 文本
  toWire(): string {
    return textOf(this.percentValue, RATE_SPEC);
  }

  // JSON 序列化输出 canonical 文本
  toJSON(): string {
    return this.toWire();
  }
}

export function isMoney(value: unknown): value is Money {
  return value instanceof Money;
}

export function isQuantity(value: unknown): value is Quantity {
  return value instanceof Quantity;
}

export function isRate(value: unknown): value is Rate {
  return value instanceof Rate;
}
