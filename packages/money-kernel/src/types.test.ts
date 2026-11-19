import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { isMoney, isQuantity, isRate, Money, Quantity, Rate } from './types.js';
import { MoneyError } from './errors.js';

describe('value objects', () => {
  it('Money.from is strict and does not round', () => {
    assert.equal(Money.from('12.3').toWire(), '12.30');
    assert.throws(
      () => Money.from('12.345'),
      (e: unknown) => e instanceof MoneyError && e.code === 'SCALE_EXCEEDED',
    );
    assert.equal(Money.from('9999999999.99').toWire(), '9999999999.99');
    assert.throws(
      () => Money.from('999999999999.99'),
      (e: unknown) => e instanceof MoneyError && e.code === 'OUT_OF_RANGE',
    );
    assert.throws(
      () => Money.from('9999999999.99').plus(Money.from('0.01')),
      (e: unknown) => e instanceof MoneyError && e.code === 'OUT_OF_RANGE',
    );
  });

  it('Money.round performs explicit half-up rounding', () => {
    assert.equal(Money.round('12.345').toWire(), '12.35');
    assert.equal(Money.round('-1.005').toWire(), '-1.01');
  });

  it('Money arithmetic preserves value', () => {
    assert.equal(Money.from('1.10').plus(Money.from('2.20')).toWire(), '3.30');
    assert.equal(Money.from('3.30').minus(Money.from('0.30')).toWire(), '3.00');
    assert.equal(Money.from('1.00').negated().toWire(), '-1.00');
    assert.equal(Money.from('-1.00').abs().toWire(), '1.00');
    assert.equal(Money.from('1.00').equals(Money.from('1.0')), true);
    assert.equal(Money.from('1.00').compare(Money.from('2.00')), -1);
    assert.equal(Money.from('0').isZero(), true);
    assert.equal(Money.from('-1').isNegative(), true);
  });

  it('Money.sum aggregates and serializes to JSON text', () => {
    assert.equal(Money.sum([]).toWire(), '0.00');
    assert.equal(Money.sum([Money.from('1.10'), Money.from('2.20')]).toWire(), '3.30');
    assert.equal(JSON.stringify(Money.from('1.5')), '"1.50"');
  });

  it('Quantity is strict and rounds explicitly too', () => {
    assert.equal(Quantity.round('1.005').toWire(), '1.01');
    assert.throws(
      () => Quantity.from('1.005'),
      (e: unknown) => e instanceof MoneyError && e.code === 'SCALE_EXCEEDED',
    );
    assert.equal(Quantity.from('2').minus(Quantity.from('0.5')).toWire(), '1.50');
    assert.throws(
      () => Quantity.from('999999999999.99'),
      (e: unknown) => e instanceof MoneyError && e.code === 'OUT_OF_RANGE',
    );
  });

  it('Rate accepts percent and ratio', () => {
    assert.equal(Rate.percent('13').toWire(), '13.00');
    assert.equal(Rate.ratio('0.13').toWire(), '13.00');
    assert.equal(Rate.percent('100').toRatio().toFixed(2), '1.00');
    assert.equal(Rate.percent('13').equals(Rate.percent('13.00')), true);
    assert.equal(Rate.percent('13').compare(Rate.percent('9')), 1);
    assert.equal(JSON.stringify(Rate.percent('13')), '"13.00"');
  });

  it('Rate handles boundaries and ratio round-trip', () => {
    assert.equal(Rate.percent('0').toWire(), '0.00');
    assert.equal(Rate.percent('0.01').toWire(), '0.01');
    assert.equal(Rate.percent('100').toWire(), '100.00');
    assert.equal(Rate.ratio('0.13').toWire(), '13.00');
    assert.equal(Rate.percent('27.75').toRatio().toFixed(4), '0.2775');
    assert.equal(Rate.percent('9').compare(Rate.percent('13')), -1);
  });

  it('value object brands survive duplicate module copies', () => {
    const forgedMoney = { [Symbol.for('@butler/money-kernel/Money')]: true };
    const forgedQuantity = { [Symbol.for('@butler/money-kernel/Quantity')]: true };
    const forgedRate = { [Symbol.for('@butler/money-kernel/Rate')]: true };
    assert.equal(forgedMoney instanceof Money, true);
    assert.equal(isMoney(forgedMoney), true);
    assert.equal(forgedMoney instanceof Quantity, false);
    assert.equal(forgedQuantity instanceof Quantity, true);
    assert.equal(isQuantity(forgedQuantity), true);
    assert.equal(forgedRate instanceof Rate, true);
    assert.equal(isRate(forgedRate), true);
    assert.equal({} instanceof Money, false);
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
