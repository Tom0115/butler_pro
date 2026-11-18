import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { add, cmp, div, isZero, mul, neg, sub } from './arithmetic.js';
import { MoneyError } from './errors.js';

describe('arithmetic', () => {
  it('adds and subtracts exactly', () => {
    assert.equal(add('0.1', '0.2').toFixed(2), '0.30');
    assert.equal(sub('1.00', '0.30').toFixed(2), '0.70');
    assert.equal(neg('1.23').toFixed(2), '-1.23');
    assert.equal(add('9999999999.99', '0.01').toFixed(2), '10000000000.00');
    assert.equal(neg('0').toFixed(2), '0.00');
  });

  it('multiplies without premature rounding', () => {
    assert.equal(mul('1.005', '100').toFixed(4), '100.5000');
  });

  it('divides and guards division by zero', () => {
    assert.equal(div('1', '4').toFixed(2), '0.25');
    assert.throws(
      () => div('1', '0'),
      (e: unknown) => e instanceof MoneyError && e.code === 'DIVISION_BY_ZERO',
    );
  });

  it('compares and tests zero', () => {
    assert.equal(cmp('1.00', '1.00'), 0);
    assert.equal(cmp('1.01', '1.00'), 1);
    assert.equal(cmp('0.99', '1.00'), -1);
    assert.equal(isZero('-0'), true);
  });
});
