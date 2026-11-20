import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DISCOUNT_RATE_MAX_TEXT as K_DISCOUNT_MAX,
  DISCOUNT_RATE_MIN_TEXT as K_DISCOUNT_MIN,
  MONEY_MAX_TEXT as K_MONEY_MAX,
  RATE_MAX_TEXT as K_RATE_MAX,
  RATE_MIN_TEXT as K_RATE_MIN,
} from '@butler/money-kernel';
import {
  DISCOUNT_RATE_MAX_TEXT,
  DISCOUNT_RATE_MIN_TEXT,
  MONEY_MAX_TEXT,
  RATE_MAX_TEXT,
  RATE_MIN_TEXT,
} from '../core/money-field.js';

describe('money contract limits', () => {
  it('stays identical to kernel registry', () => {
    assert.equal(MONEY_MAX_TEXT, K_MONEY_MAX);
    assert.equal(RATE_MIN_TEXT, K_RATE_MIN);
    assert.equal(RATE_MAX_TEXT, K_RATE_MAX);
    assert.equal(DISCOUNT_RATE_MIN_TEXT, K_DISCOUNT_MIN);
    assert.equal(DISCOUNT_RATE_MAX_TEXT, K_DISCOUNT_MAX);
  });
});
