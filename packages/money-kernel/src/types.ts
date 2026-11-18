import type { Decimal } from 'decimal.js';
import { add as addDecimal, cmp, neg as negDecimal, sub as subDecimal } from './arithmetic.js';
import { MAX_RATE, MIN_RATE, MONEY_SCALE, QUANTITY_SCALE, RATE_SCALE } from './constants.js';
import { dec, type DecInput } from './decimal.js';
import { MoneyError } from './errors.js';
import { assertScaleWithin, quantize } from './rounding.js';

export class Money {
  private readonly value: Decimal;

  private constructor(value: Decimal) {
    this.value = value;
  }

  static from(value: DecInput): Money {
    return new Money(quantize(value, MONEY_SCALE));
  }

  static zero(): Money {
    return new Money(quantize('0', MONEY_SCALE));
  }

  plus(other: Money): Money {
    return new Money(addDecimal(this.value, other.value));
  }

  minus(other: Money): Money {
    return new Money(subDecimal(this.value, other.value));
  }

  negated(): Money {
    return new Money(negDecimal(this.value));
  }

  compare(other: Money): number {
    return cmp(this.value, other.value);
  }

  equals(other: Money): boolean {
    return this.value.equals(other.value);
  }

  isZero(): boolean {
    return this.value.isZero();
  }

  toDecimal(): Decimal {
    return this.value;
  }

  toWire(): string {
    return this.value.toFixed(MONEY_SCALE);
  }
}

export class Quantity {
  private readonly value: Decimal;

  private constructor(value: Decimal) {
    this.value = value;
  }

  static from(value: DecInput): Quantity {
    return new Quantity(quantize(value, QUANTITY_SCALE));
  }

  static zero(): Quantity {
    return Quantity.from('0');
  }

  plus(other: Quantity): Quantity {
    return new Quantity(addDecimal(this.value, other.value));
  }

  minus(other: Quantity): Quantity {
    return new Quantity(subDecimal(this.value, other.value));
  }

  negated(): Quantity {
    return new Quantity(negDecimal(this.value));
  }

  compare(other: Quantity): number {
    return cmp(this.value, other.value);
  }

  isZero(): boolean {
    return this.value.isZero();
  }

  toDecimal(): Decimal {
    return this.value;
  }

  toWire(): string {
    return this.value.toFixed(QUANTITY_SCALE);
  }
}

// 内部存的是百分数，也就是百分比%
export class Rate {
  private readonly percentValue: Decimal;

  private constructor(value: Decimal) {
    this.percentValue = value;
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
    return new Rate(quantize(d, RATE_SCALE));
  }

  // 按比率构造
  static ratio(value: DecInput): Rate {
    return Rate.percent(dec(value).times(100));
  }

  // 百分数 -> 比率
  toRatio(): Decimal {
    return this.percentValue.div(100);
  }

  toWire(): string {
    return this.percentValue.toFixed(RATE_SCALE);
  }
}
