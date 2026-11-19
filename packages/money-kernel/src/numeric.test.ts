import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { assertFits, maxOf, quantize } from './numeric.js';
import { textOf } from './text.js';
import { defineSpec, MONEY_SPEC } from './constants.js';

const COST_SPEC = defineSpec(12, 4);
import { dec } from './decimal.js';
import { MoneyError } from './errors.js';

describe('numeric', () => {
  it('rounds money half-up to two decimals', () => {
    assert.equal(textOf('1.005', MONEY_SPEC), '1.01');
    assert.equal(textOf('1.004', MONEY_SPEC), '1.00');
    assert.equal(textOf('-1.005', MONEY_SPEC), '-1.01');
    assert.equal(textOf('12.3', MONEY_SPEC), '12.30');
  });

  it('normalizes negative zero', () => {
    assert.equal(textOf('-0', MONEY_SPEC), '0.00');
    assert.equal(quantize('-0.00', MONEY_SPEC).toFixed(2), '0.00');
  });

  it('rounds cost to four decimals', () => {
    assert.equal(textOf('1.23456', COST_SPEC), '1.2346');
    assert.equal(quantize('1.2345', COST_SPEC).toFixed(4), '1.2345');
  });

  it('rejects values beyond range', () => {
    assert.throws(
      () => quantize('10000000000', MONEY_SPEC),
      (e: unknown) => e instanceof MoneyError && e.code === 'OUT_OF_RANGE',
    );
  });

  it('strict text rejects extra decimals', () => {
    assert.throws(
      () => textOf('1.234', MONEY_SPEC, true),
      (e: unknown) => e instanceof MoneyError && e.code === 'SCALE_EXCEEDED',
    );
    assert.equal(textOf('12.3', MONEY_SPEC, true), '12.30');
    assert.equal(textOf('1.2345', COST_SPEC, true), '1.2345');
    assert.throws(() => textOf('1.23456', COST_SPEC, true), MoneyError);
  });

  it('derives max from spec', () => {
    assert.equal(maxOf(MONEY_SPEC).toFixed(2), '9999999999.99');
    assert.equal(maxOf(COST_SPEC).toFixed(4), '99999999.9999');
  });

  it('assertFits checks scale and magnitude together', () => {
    assert.equal(assertFits(dec('12.30'), MONEY_SPEC).toFixed(2), '12.30');
    assert.throws(
      () => assertFits(dec('12.345'), MONEY_SPEC),
      (e: unknown) => e instanceof MoneyError && e.code === 'SCALE_EXCEEDED',
    );
    assert.throws(
      () => assertFits(dec('999999999999.99'), MONEY_SPEC),
      (e: unknown) => e instanceof MoneyError && e.code === 'OUT_OF_RANGE',
    );
  });

  it('quantize is idempotent', () => {
    assert.equal(quantize(quantize('1.005', MONEY_SPEC), MONEY_SPEC).toFixed(2), '1.01');
  });
});
