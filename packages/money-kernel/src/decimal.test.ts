import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Decimal } from 'decimal.js';
import { dec, describe as describeValue, isDecimalText, MoneyDecimal } from './decimal.js';
import { MoneyError } from './errors.js';

describe('dec', () => {
  it('accepts decimal text', () => {
    assert.equal(dec('12.34').toFixed(2), '12.34');
  });

  it('rejects number at runtime', () => {
    assert.throws(
      () => dec(12.34 as unknown as string),
      (e: unknown) => e instanceof MoneyError && e.code === 'INVALID_DECIMAL',
    );
  });

  it('rejects invalid text', () => {
    assert.throws(() => dec('1e3'), MoneyError);
    assert.throws(() => dec(' 1'), MoneyError);
    assert.throws(() => dec('+1'), MoneyError);
    assert.throws(() => dec(''), MoneyError);
    assert.throws(() => dec('.5'), MoneyError);
    assert.throws(
      () => dec('1'.repeat(101)),
      (e: unknown) => e instanceof MoneyError && e.code === 'INVALID_DECIMAL',
    );
  });

  it('normalizes a foreign precision instance', () => {
    const LowPrecision = Decimal.clone({ precision: 20 });
    const foreign = new LowPrecision('9999999999.99');
    const normalized = dec(foreign as unknown as Decimal);
    assert.equal(normalized.constructor, MoneyDecimal);
    assert.equal(normalized.toFixed(2), '9999999999.99');
  });

  it('rejects non-finite Decimal instances', () => {
    assert.throws(
      () => dec(new Decimal(NaN)),
      (e: unknown) => e instanceof MoneyError && e.code === 'INVALID_DECIMAL',
    );
    assert.throws(
      () => dec(new Decimal(Infinity)),
      (e: unknown) => e instanceof MoneyError && e.code === 'INVALID_DECIMAL',
    );
  });

  it('validates text shape', () => {
    assert.equal(isDecimalText('12.30'), true);
    assert.equal(isDecimalText('-0.01'), true);
    assert.equal(isDecimalText('1e3'), false);
    assert.equal(isDecimalText('.5'), false);
  });

  it('describes values for messages', () => {
    assert.equal(describeValue(null), 'null');
    assert.equal(describeValue(undefined), 'undefined');
    assert.equal(describeValue(1), '1');
  });

  it('reports the offending input under a single context key', () => {
    const contextOf = (fn: () => unknown): unknown => {
      try {
        fn();
      } catch (e) {
        return (e as MoneyError).context;
      }
      return undefined;
    };
    assert.deepEqual(
      contextOf(() => dec('abc')),
      { input: 'abc' },
    );
    assert.deepEqual(
      contextOf(() => dec(12.34 as unknown as string)),
      { input: '12.34' },
    );
    assert.deepEqual(
      contextOf(() => dec({} as unknown as string)),
      { input: '[object Object]' },
    );
    assert.deepEqual(
      contextOf(() => dec(new Decimal(NaN))),
      { input: 'Decimal(NaN)' },
    );
  });
});
