import type { Decimal } from 'decimal.js';
import { dec, type DecInput } from './decimal.js';
import { MoneyError } from './errors.js';
import {
  MAX_RATE,
  MIN_RATE,
  MONEY_SCALE,
  QUANTITY_SCALE,
  RATE_SCALE,
  type MoneyScale,
} from './constants.js';
import { assertScaleWithin, guardMagnitude, quantize } from './rounding.js';

// 标量金额基类：内部 Decimal 存于注册表不外露；提供同量纲的加减/取负/比较/序列化。
// Brand 为幻影品牌，保证 Money 与 Quantity 结构不兼容（TS 结构性类型下的量纲隔离）。
export abstract class ScaledAmount<Brand extends string, Self extends ScaledAmount<Brand, Self>> {
  declare readonly __brand: Brand;

  protected readonly value: Decimal;

  protected constructor(value: Decimal) {
    this.value = value;
    Object.freeze(this);
  }

  protected abstract get scale(): MoneyScale;

  protected abstract create(value: Decimal): Self;

  // 加法：两个标量精确相加，量级按本类型位宽护栏
  plus(other: Self): Self {
    return this.create(guardMagnitude(this.value.plus(other.value), this.scale));
  }

  // 减法：精确相减，可为负
  minus(other: Self): Self {
    return this.create(guardMagnitude(this.value.minus(other.value), this.scale));
  }

  // 取负：方向反转（冲正/红字）
  negated(): Self {
    return this.create(guardMagnitude(this.value.negated(), this.scale));
  }

  // 取绝对值
  abs(): Self {
    return this.create(guardMagnitude(this.value.abs(), this.scale));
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

  // 序列化唯一出口：固定本类型位宽的 canonical 文本
  toWire(): string {
    return this.value.toFixed(this.scale);
  }

  // JSON 序列化同样输出 canonical 文本，避免暴露内部结构
  toJSON(): string {
    return this.toWire();
  }
}

// 金额：2 位小数
export class Money extends ScaledAmount<'money', Money> {
  private constructor(value: Decimal) {
    super(value);
  }

  // 严格构造：小数位超过 2 位直接报错，不静默舍入
  static from(value: DecInput): Money {
    return new Money(assertScaleWithin(dec(value), MONEY_SCALE));
  }

  // 显式舍入构造：half-up 量化到 2 位（公式结果专用）
  static round(value: DecInput): Money {
    return new Money(quantize(value, MONEY_SCALE));
  }

  static zero(): Money {
    return new Money(quantize('0', MONEY_SCALE));
  }

  // 合计：空数组返回 0，逐项精确相加
  static sum(items: readonly Money[]): Money {
    return items.reduce<Money>((acc, item) => acc.plus(item), Money.zero());
  }

  protected get scale(): MoneyScale {
    return MONEY_SCALE;
  }

  protected create(value: Decimal): Money {
    return new Money(value);
  }
}

// 数量：2 位小数，与金额量纲隔离
export class Quantity extends ScaledAmount<'quantity', Quantity> {
  private constructor(value: Decimal) {
    super(value);
  }

  static from(value: DecInput): Quantity {
    return new Quantity(assertScaleWithin(dec(value), QUANTITY_SCALE));
  }

  static round(value: DecInput): Quantity {
    return new Quantity(quantize(value, QUANTITY_SCALE));
  }

  static zero(): Quantity {
    return new Quantity(quantize('0', QUANTITY_SCALE));
  }

  static sum(items: readonly Quantity[]): Quantity {
    return items.reduce<Quantity>((acc, item) => acc.plus(item), Quantity.zero());
  }

  protected get scale(): MoneyScale {
    return QUANTITY_SCALE;
  }

  protected create(value: Decimal): Quantity {
    return new Quantity(value);
  }
}

// 内部存的是百分数，也就是百分比%
export class Rate {
  private readonly percentValue: Decimal;

  private constructor(value: Decimal) {
    this.percentValue = value;
    Object.freeze(this);
  }

  // 按百分数构造
  static percent(value: DecInput): Rate {
    const d = assertScaleWithin(dec(value), RATE_SCALE);
    // lt：小于
    if (d.lt(MIN_RATE) || d.gt(MAX_RATE)) {
      throw new MoneyError(
        'RATE_OUT_OF_RANGE',
        'INPUT',
        '费率须在 ' + MIN_RATE + '–' + MAX_RATE + ' 之间: ' + d.toFixed(),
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
    return this.percentValue.toFixed(RATE_SCALE);
  }

  // JSON 序列化输出 canonical 文本
  toJSON(): string {
    return this.toWire();
  }
}
