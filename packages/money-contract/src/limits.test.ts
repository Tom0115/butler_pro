import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_DISCOUNT_PERCENT, MAX_MONEY_TEXT, MIN_DISCOUNT_PERCENT } from './limits.js';

describe('money limits', () => {
  it('MAX_MONEY_TEXT derives from MONEY_SPEC(12,2)', () => {
    assert.equal(MAX_MONEY_TEXT, '9999999999.99');
  });

  it('discount percent bounds derive from kernel constants', () => {
    assert.equal(MIN_DISCOUNT_PERCENT, 0.01);
    assert.equal(MAX_DISCOUNT_PERCENT, 100);
  });
});
