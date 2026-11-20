import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DISCOUNT_RATE_MAX_TEXT,
  DISCOUNT_RATE_MIN_TEXT,
  MONEY_MAX_TEXT,
  MONEY_SCALE,
  MONEY_ZERO_TEXT,
  QUANTITY_MAX_TEXT,
  QUANTITY_SCALE,
  RATE_MAX_TEXT,
  RATE_MIN_TEXT,
  RATE_SCALE,
} from './constants.js';

describe('money constants', () => {
  it('pins scales', () => {
    assert.equal(MONEY_SCALE, 2);
    assert.equal(QUANTITY_SCALE, 2);
    assert.equal(RATE_SCALE, 2);
  });

  it('pins canonical bound texts', () => {
    assert.equal(MONEY_MAX_TEXT, '9999999999.99');
    assert.equal(QUANTITY_MAX_TEXT, '9999999999.99');
    assert.equal(MONEY_ZERO_TEXT, '0.00');
    assert.equal(RATE_MIN_TEXT, '0.00');
    assert.equal(RATE_MAX_TEXT, '100.00');
    assert.equal(DISCOUNT_RATE_MIN_TEXT, '0.01');
    assert.equal(DISCOUNT_RATE_MAX_TEXT, '100.00');
  });
});
