import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  cmpMoney,
  exactMoney,
  exactQuantity,
  isNegDecimal,
  exactRate,
  roundMoney,
  roundQuantity,
  subMoney,
  sumMoney,
  sumQuantity,
} from './values.js';
import { MoneyError } from './errors.js';

function throwsCode(code: string, fn: () => unknown): void {
  assert.throws(fn, (e: unknown) => e instanceof MoneyError && e.code === code);
}

describe('exactMoney', () => {
  it('canonicalizes valid text without rounding', () => {
    assert.equal(exactMoney('12.3'), '12.30');
    assert.equal(exactMoney('12'), '12.00');
    assert.equal(exactMoney('9999999999.99'), '9999999999.99');
    assert.equal(exactMoney('-5.00'), '-5.00');
  });

  it('normalizes negative zero', () => {
    assert.equal(exactMoney('-0.00'), '0.00');
    assert.equal(exactMoney('-0'), '0.00');
  });

  it('rejects extra decimals instead of silent rounding', () => {
    throwsCode('SCALE_EXCEEDED', () => exactMoney('12.345'));
  });

  it('rejects out-of-magnitude values', () => {
    throwsCode('OUT_OF_RANGE', () => exactMoney('999999999999.99'));
    throwsCode('OUT_OF_RANGE', () => exactMoney('-999999999999.99'));
  });

  it('rejects number input', () => {
    throwsCode('INVALID_DECIMAL', () => exactMoney(12.3 as never));
  });
});

describe('roundMoney', () => {
  it('rounds half-up to two decimals', () => {
    assert.equal(roundMoney('12.345'), '12.35');
    assert.equal(roundMoney('-1.005'), '-1.01');
    assert.equal(roundMoney('0.005'), '0.01');
    assert.equal(roundMoney('12'), '12.00');
  });

  it('rejects values exceeding magnitude after rounding', () => {
    throwsCode('OUT_OF_RANGE', () => roundMoney('9999999999.995'));
  });
});

describe('quantity', () => {
  it('keeps negative values and normalizes negative zero', () => {
    assert.equal(exactQuantity('-3.50'), '-3.50');
    assert.equal(roundQuantity('-0.004'), '0.00');
    assert.equal(exactQuantity('-0.00'), '0.00');
    throwsCode('OUT_OF_RANGE', () => exactQuantity('999999999999.99'));
  });
});

describe('sumMoney / sumQuantity', () => {
  it('sums exactly and returns canonical text', () => {
    assert.equal(sumMoney([]), '0.00');
    assert.equal(sumMoney(['1.10', '2.20']), '3.30');
    assert.equal(sumMoney(['-1.00', '0.50']), '-0.50');
    assert.equal(sumQuantity(['0.5', '2.25']), '2.75');
  });

  it('validates every element', () => {
    throwsCode('SCALE_EXCEEDED', () => sumMoney(['1.00', '2.345']));
    throwsCode('OUT_OF_RANGE', () => sumQuantity(['9999999999.99', '0.01']));
  });
});

describe('subMoney / cmpMoney / isNegDecimal', () => {
  it('subtracts and compares', () => {
    assert.equal(subMoney('3.30', '0.30'), '3.00');
    assert.equal(subMoney('1.00', '3.00'), '-2.00');
    assert.equal(cmpMoney('1.00', '2.00'), -1);
    assert.equal(cmpMoney('2.00', '1.00'), 1);
    assert.equal(cmpMoney('1.00', '1.00'), 0);
    assert.equal(isNegDecimal('-0.01'), true);
    assert.equal(isNegDecimal('0.00'), false);
    assert.equal(isNegDecimal('-0'), false);
    assert.equal(isNegDecimal('-0.00'), false);
    assert.equal(isNegDecimal('5'), false);
  });
});

describe('exactRate', () => {
  it('canonicalizes percent text within 0-100', () => {
    assert.equal(exactRate('13'), '13.00');
    assert.equal(exactRate('13.5'), '13.50');
    assert.equal(exactRate('0'), '0.00');
    assert.equal(exactRate('100'), '100.00');
  });

  it('rejects out-of-range and extra decimals', () => {
    throwsCode('RATE_OUT_OF_RANGE', () => exactRate('100.01'));
    throwsCode('RATE_OUT_OF_RANGE', () => exactRate('-1'));
    throwsCode('SCALE_EXCEEDED', () => exactRate('13.456'));
  });
});
