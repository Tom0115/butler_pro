import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Money, Quantity, Rate } from './types.js';
import { MoneyError } from './errors.js';

describe('value objects', () => {
  it('Money quantizes and formats on construction', () => {
    const m = Money.from('12.345');
    assert.equal(m.toWire(), '12.35');
    assert.equal(m.currency, 'CNY');
  });

  it('Money arithmetic keeps currency', () => {
    assert.equal(Money.from('1.10').plus(Money.from('2.20')).toWire(), '3.30');
    assert.equal(Money.from('3.30').minus(Money.from('0.30')).toWire(), '3.00');
    assert.equal(Money.from('1.00').negated().toWire(), '-1.00');
    assert.equal(Money.from('1.00').equals(Money.from('1.0')), true);
  });

  it('Quantity normalizes two decimals', () => {
    assert.equal(Quantity.from('1.005').toWire(), '1.01');
    assert.equal(Quantity.from('2').minus(Quantity.from('0.5')).toWire(), '1.50');
  });

  it('Rate accepts percent and ratio', () => {
    assert.equal(Rate.percent('13').toWire(), '13.00');
    assert.equal(Rate.ratio('0.13').toWire(), '13.00');
    assert.equal(Rate.percent('100').toRatio().toFixed(2), '1.00');
  });

  it('Rate rejects out of range and extra decimals', () => {
    assert.throws(
      () => Rate.percent('101'),
      (e: unknown) => e instanceof MoneyError && e.code === 'RATE_OUT_OF_RANGE',
    );
    assert.throws(() => Rate.percent('-1'), MoneyError);
    assert.throws(
      () => Rate.percent('13.456'),
      (e: unknown) => e instanceof MoneyError && e.code === 'SCALE_EXCEEDED',
    );
  });
});
