import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { COST_SPEC, MONEY_SPEC, QUANTITY_SPEC, RATE_SPEC, defineSpec } from './constants.js';

describe('DecimalSpec', () => {
  it('defines frozen specs', () => {
    assert.equal(MONEY_SPEC.precision, 12);
    assert.equal(MONEY_SPEC.scale, 2);
    assert.equal(QUANTITY_SPEC.scale, 2);
    assert.equal(COST_SPEC.scale, 4);
    assert.equal(RATE_SPEC.precision, 5);
    assert.equal(Object.isFrozen(MONEY_SPEC), true);
    assert.throws(() => {
      (MONEY_SPEC as unknown as { scale: number }).scale = 9;
    });
  });

  it('rejects invalid precision/scale', () => {
    assert.throws(() => defineSpec(2, 2));
    assert.throws(() => defineSpec(2, 3));
    assert.throws(() => defineSpec(12, -1));
    assert.throws(() => defineSpec(12.5, 2));
    assert.throws(() => defineSpec(12, 2.5));
  });
});
