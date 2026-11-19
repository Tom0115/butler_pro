import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { add, cmp, neg, sub } from './arithmetic.js';
import { quantize } from './rounding.js';
import { textOf } from './text.js';
import { MONEY_SPEC } from './constants.js';

function makeRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0xffffffff;
  };
}

function randomTwoDecimal(rng: () => number): string {
  const sign = rng() < 0.5 ? '-' : '';
  const integer = Math.floor(rng() * 1000000);
  const cents = Math.floor(rng() * 100);
  return sign + String(integer) + '.' + (cents < 10 ? '0' + String(cents) : String(cents));
}

describe('invariants', () => {
  it('add then subtract returns the original value', () => {
    const rng = makeRng(12345);
    for (let i = 0; i < 1000; i++) {
      const a = randomTwoDecimal(rng);
      const b = randomTwoDecimal(rng);
      assert.equal(sub(add(a, b), b).toFixed(2), quantize(a, MONEY_SPEC).toFixed(2));
    }
  });

  it('negation is an involution', () => {
    const rng = makeRng(24680);
    for (let i = 0; i < 1000; i++) {
      const a = randomTwoDecimal(rng);
      assert.equal(neg(neg(a)).toFixed(2), quantize(a, MONEY_SPEC).toFixed(2));
    }
  });

  it('rounding is idempotent and monotone', () => {
    const rng = makeRng(98765);
    for (let i = 0; i < 1000; i++) {
      const a = randomTwoDecimal(rng);
      const b = randomTwoDecimal(rng);
      assert.equal(quantize(quantize(a, MONEY_SPEC), MONEY_SPEC).toFixed(2), quantize(a, MONEY_SPEC).toFixed(2));
      if (cmp(a, b) <= 0) {
        assert.ok(cmp(quantize(a, MONEY_SPEC), quantize(b, MONEY_SPEC)) <= 0);
      }
    }
  });

  it('moneyText always emits canonical two-decimal text', () => {
    const rng = makeRng(555);
    for (let i = 0; i < 500; i++) {
      const text = textOf(randomTwoDecimal(rng), MONEY_SPEC);
      assert.match(text, /^-?\d+\.\d{2}$/);
      assert.notEqual(text, '-0.00');
    }
  });
});
