import type { Decimal } from 'decimal.js';
import { add as addDecimal, cmp, neg as negDecimal, sub as subDecimal } from './arithmetic.js';
import {
  CURRENCY_CNY,
  MAX_RATE,
  MIN_RATE,
  MONEY_SCALE,
  QUANTITY_SCALE,
  RATE_SCALE,
} from './constants.js';
import { dec, type DecInput } from './decimal.js';
import { MoneyError } from './errors.js';
import { assertScaleWithin, quantize } from './rounding.js';

export type Currency = 'CNY';

export class Money {
  private readonly value: Decimal;
  readonly currency: Currency;

  private constructor(value: Decimal, currency: Currency) {
    this.value = value;
    this.currency = currency;
  }

  static from(value: DecInput, currency: Currency = CURRENCY_CNY): Money {
    return new Money(quantize(value, MONEY_SCALE), currency);
  }

  static zero(currency: Currency = CURRENCY_CNY): Money {
    return new Money(quantize('0', MONEY_SCALE), currency);
  }

  plus(other: Money): Money {
    assertSameCurrency(this, other);
    return new Money(addDecimal(this.value, other.value), this.currency);
  }

  minus(other: Money): Money {
    assertSameCurrency(this, other);
    return new Money(subDecimal(this.value, other.value), this.currency);
  }

  negated(): Money {
    return new Money(negDecimal(this.value), this.currency);
  }

  compare(other: Money): number {
    assertSameCurrency(this, other);
    return cmp(this.value, other.value);
  }

  equals(other: Money): boolean {
    return this.currency === other.currency && this.value.equals(other.value);
  }

  isZero(): boolean {
    return this.value.isZero();
  }

  toDecimal(): Decimal {
    return this.value;
  }

  toWire(): string {
    return this.value.toFixed(2);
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
    return this.value.toFixed(2);
  }
}

export class Rate {
  private readonly percentValue: Decimal;

  private constructor(value: Decimal) {
    this.percentValue = value;
  }

  static percent(value: DecInput): Rate {
    const d = assertScaleWithin(dec(value), RATE_SCALE);
    if (d.lt(MIN_RATE) || d.gt(MAX_RATE)) {
      throw new MoneyError(
        'RATE_OUT_OF_RANGE',
        'INPUT',
        '费率须在 ' + MIN_RATE + '–' + MAX_RATE + ' 之间: ' + d.toFixed(),
      );
    }
    return new Rate(quantize(d, RATE_SCALE));
  }

  static ratio(value: DecInput): Rate {
    return Rate.percent(dec(value).times(100));
  }

  toPercent(): Decimal {
    return this.percentValue;
  }

  toRatio(): Decimal {
    return this.percentValue.div(100);
  }

  toWire(): string {
    return this.percentValue.toFixed(2);
  }
}

function assertSameCurrency(a: Money, b: Money): void {
  if (a.currency !== b.currency) {
    throw new MoneyError('CURRENCY_MISMATCH', 'DOMAIN', '币种不一致: ' + a.currency + ' vs ' + b.currency);
  }
}
