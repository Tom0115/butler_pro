import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { costText, costTextStrict, moneyText, moneyTextStrict, quantize, round2, round4 } from './rounding.js';
import { MoneyError } from './errors.js';

describe('rounding', () => {
  it('rounds money half-up to two decimals', () => {
    assert.equal(moneyText('1.005'), '1.01');
    assert.equal(moneyText('1.004'), '1.00');
    assert.equal(moneyText('-1.005'), '-1.01');
    assert.equal(moneyText('12.3'), '12.30');
  });

  it('normalizes negative zero', () => {
    assert.equal(moneyText('-0'), '0.00');
    assert.equal(round2('-0.00').toFixed(2), '0.00');
  });

  it('rounds cost to four decimals', () => {
    assert.equal(costText('1.23456'), '1.2346');
    assert.equal(round4('1.2345').toFixed(4), '1.2345');
  });

  it('rejects values beyond range', () => {
    assert.throws(
      () => round2('10000000000'),
      (e: unknown) => e instanceof MoneyError && e.code === 'OUT_OF_RANGE',
    );
  });

  it('strict export rejects extra decimals', () => {
    assert.throws(
      () => moneyTextStrict('1.234'),
      (e: unknown) => e instanceof MoneyError && e.code === 'SCALE_EXCEEDED',
    );
    assert.equal(moneyTextStrict('12.3'), '12.30');
    assert.equal(costTextStrict('1.2345'), '1.2345');
    assert.throws(() => costTextStrict('1.23456'), MoneyError);
  });

  it('quantize is idempotent', () => {
    assert.equal(quantize(quantize('1.005', 2), 2).toFixed(2), '1.01');
  });
});
