import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Money, Quantity, Rate } from '../types.js';
import { MoneyError } from '../errors.js';
import { lineAmount, lineAmountFromPrice } from './line.js';
import { applyDiscountRate, applyOrderDiscount } from './discount.js';
import { taxOf, grossOf, inclusiveSplit } from './tax.js';
import { allocate } from './allocate.js';
import { invoiceReference } from './invoice.js';

function makeRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0xffffffff;
  };
}

describe('lineAmount', () => {
  it('rounds price times quantity to two decimals', () => {
    assert.equal(lineAmount(Money.from('99.99'), Quantity.from('3')).toWire(), '299.97');
    assert.equal(lineAmount(Money.from('12.80'), Quantity.from('0.5')).toWire(), '6.40');
  });
});

describe('lineAmountFromPrice', () => {
  it('applies discount then quantity in one step', () => {
    assert.equal(lineAmountFromPrice(Money.from('100.00'), Rate.percent('88'), Quantity.from('2')).toWire(), '176.00');
    assert.equal(lineAmountFromPrice(Money.from('100.00'), Rate.percent('100'), Quantity.from('3')).toWire(), '300.00');
  });

  it('rejects an out-of-range discount rate', () => {
    assert.throws(
      () => lineAmountFromPrice(Money.from('100.00'), Rate.percent('0'), Quantity.from('1')),
      (e: unknown) => e instanceof MoneyError && e.code === 'RATE_OUT_OF_RANGE',
    );
  });
});

describe('applyDiscountRate', () => {
  it('applies percent discount at the discount price boundary', () => {
    assert.equal(applyDiscountRate(Money.from('100.00'), Rate.percent('88')).toWire(), '88.00');
    assert.equal(applyDiscountRate(Money.from('100.00'), Rate.percent('100')).toWire(), '100.00');
    assert.equal(applyDiscountRate(Money.from('10000.00'), Rate.percent('0.01')).toWire(), '1.00');
    assert.equal(applyDiscountRate(Money.from('100.00'), Rate.percent('27.7')).toWire(), '27.70');
  });

  it('rejects a zero discount rate', () => {
    assert.throws(
      () => applyDiscountRate(Money.from('100.00'), Rate.percent('0')),
      (e: unknown) => e instanceof MoneyError && e.code === 'RATE_OUT_OF_RANGE',
    );
  });
});

describe('applyOrderDiscount', () => {
  it('validates discount within [0, gross]', () => {
    assert.throws(
      () => applyOrderDiscount(Money.from('100.00'), Money.from('150.00')),
      (e: unknown) => e instanceof MoneyError && e.code === 'OUT_OF_RANGE',
    );

    assert.throws(
      () => applyOrderDiscount(Money.from('100.00'), Money.from('-5.00')),
      (e: unknown) => e instanceof MoneyError && e.code === 'NEGATIVE_NOT_ALLOWED',
    );

    const zero = applyOrderDiscount(Money.from('100.00'), Money.from('0'));
    assert.equal(zero.net.toWire(), '100.00');

    const normal = applyOrderDiscount(Money.from('113.00'), Money.from('10.00'));
    assert.equal(normal.net.toWire(), '103.00');
  });

  it('rejects negative gross', () => {
    assert.throws(
      () => applyOrderDiscount(Money.from('-1.00'), Money.from('0')),
      (e: unknown) => e instanceof MoneyError && e.code === 'NEGATIVE_NOT_ALLOWED',
    );
  });
});

describe('tax', () => {
  it('computes tax-exclusive amount', () => {
    assert.equal(taxOf(Money.from('100.00'), Rate.percent('13')).toWire(), '13.00');
    assert.equal(grossOf(Money.from('100.00'), Money.from('13.00')).toWire(), '113.00');
  });

  it('splits gross into net and tax with identity', () => {
    const split = inclusiveSplit(Money.from('113.00'), Rate.percent('13'));
    assert.equal(split.net.toWire(), '100.00');
    assert.equal(split.tax.toWire(), '13.00');
    assert.equal(split.net.plus(split.tax).toWire(), '113.00');

    const zero = inclusiveSplit(Money.from('0'), Rate.percent('13'));
    assert.equal(zero.net.toWire(), '0.00');
    assert.equal(zero.tax.toWire(), '0.00');

    const noTax = inclusiveSplit(Money.from('113.00'), Rate.percent('0'));
    assert.equal(noTax.net.toWire(), '113.00');
    assert.equal(noTax.tax.toWire(), '0.00');
  });

  it('rejects negative gross', () => {
    assert.throws(
      () => inclusiveSplit(Money.from('-1.00'), Rate.percent('13')),
      (e: unknown) => e instanceof MoneyError && e.code === 'NEGATIVE_NOT_ALLOWED',
    );
  });

  it('allows negative net amount (reversal) with identity', () => {
    assert.equal(taxOf(Money.from('-100.00'), Rate.percent('13')).toWire(), '-13.00');
    assert.equal(grossOf(Money.from('-100.00'), Money.from('-13.00')).toWire(), '-113.00');
  });

  it('handles 100% rate and tiny amounts', () => {
    const half = inclusiveSplit(Money.from('200.00'), Rate.percent('100'));
    assert.equal(half.net.toWire(), '100.00');
    assert.equal(half.tax.toWire(), '100.00');

    const tiny = inclusiveSplit(Money.from('0.01'), Rate.percent('13'));
    assert.equal(tiny.net.toWire(), '0.01');
    assert.equal(tiny.tax.toWire(), '0.00');
    assert.equal(tiny.net.plus(tiny.tax).toWire(), '0.01');
  });

  it('keeps identity and non-negative for random gross/rate', () => {
    const rng = makeRng(4321);
    for (let i = 0; i < 300; i++) {
      const integer = Math.floor(rng() * 100000);
      const cents = Math.floor(rng() * 100);
      const grossText = String(integer) + '.' + (cents < 10 ? '0' + String(cents) : String(cents));
      const rateText = String(Math.floor(rng() * 101));
      const gross = Money.from(grossText);
      const split = inclusiveSplit(gross, Rate.percent(rateText));
      assert.equal(split.net.plus(split.tax).toWire(), gross.toWire());
      assert.ok(!split.net.isNegative());
      assert.ok(!split.tax.isNegative());
      assert.ok(split.net.compare(gross) <= 0);
    }
  });
});

describe('allocate', () => {
  it('conserves the total with largest remainder', () => {
    const parts = allocate(Money.from('100.00'), ['1', '1', '1']);
    assert.deepEqual(parts.map((p) => p.toWire()), ['33.34', '33.33', '33.33']);
    assert.equal(Money.sum(parts).toWire(), '100.00');
  });

  it('gives zero share to a zero weight', () => {
    const parts = allocate(Money.from('10.00'), ['0', '1']);
    assert.deepEqual(parts.map((p) => p.toWire()), ['0.00', '10.00']);
  });

  it('supports decimal weights', () => {
    const parts = allocate(Money.from('1.00'), ['0.5', '0.5']);
    assert.deepEqual(parts.map((p) => p.toWire()), ['0.50', '0.50']);
  });

  it('rejects negative total, negative weight and empty weights', () => {
    assert.throws(
      () => allocate(Money.from('-1.00'), ['1']),
      (e: unknown) => e instanceof MoneyError && e.code === 'NEGATIVE_NOT_ALLOWED',
    );
    assert.throws(
      () => allocate(Money.from('1.00'), ['-1']),
      (e: unknown) => e instanceof MoneyError && e.code === 'NEGATIVE_NOT_ALLOWED',
    );
    assert.throws(
      () => allocate(Money.from('1.00'), []),
      (e: unknown) => e instanceof MoneyError && e.code === 'INVALID_WEIGHT',
    );
  });

  it('always conserves the total for random weights', () => {
    const rng = makeRng(2026);
    for (let i = 0; i < 300; i++) {
      const total = Money.from(String(Math.floor(rng() * 100000)) + '.00');
      const count = 1 + Math.floor(rng() * 8);
      const weights: string[] = [];
      for (let j = 0; j < count; j++) weights.push(String(1 + Math.floor(rng() * 1000)));
      const parts = allocate(total, weights);
      assert.equal(Money.sum(parts).toWire(), total.toWire());
      for (const p of parts) assert.ok(!p.isNegative());
    }
  });

  it('handles zero total and a single weight', () => {
    const zero = allocate(Money.from('0'), ['1', '2']);
    assert.deepEqual(zero.map((p) => p.toWire()), ['0.00', '0.00']);
    const one = allocate(Money.from('100.00'), ['7']);
    assert.deepEqual(one.map((p) => p.toWire()), ['100.00']);
  });

  it('rejects weights whose scaled digits exceed engine precision', () => {
    assert.throws(
      () => allocate(Money.from('100.00'), ['1'.repeat(60) + '.1']),
      (e: unknown) => e instanceof MoneyError && e.code === 'INVALID_WEIGHT',
    );
  });

  it('conserves total for random decimal weights and cent totals', () => {
    const rng = makeRng(777);
    for (let i = 0; i < 300; i++) {
      const totalCents = Math.floor(rng() * 10000000);
      const whole = Math.floor(totalCents / 100);
      const frac = totalCents % 100;
      const total = Money.from(String(whole) + '.' + (frac < 10 ? '0' + String(frac) : String(frac)));
      const count = 1 + Math.floor(rng() * 6);
      const weights: string[] = [];
      for (let j = 0; j < count; j++) {
        const wInt = 1 + Math.floor(rng() * 1000);
        const wFrac = Math.floor(rng() * 100);
        weights.push(String(wInt) + '.' + (wFrac < 10 ? '0' + String(wFrac) : String(wFrac)));
      }
      const parts = allocate(total, weights);
      assert.equal(Money.sum(parts).toWire(), total.toWire());
      for (const p of parts) assert.ok(!p.isNegative());
    }
  });
});

describe('invoiceReference', () => {
  const itemA = { netAmount: Money.from('100.00'), taxAmount: Money.from('13.00'), taxRate: Rate.percent('13') };
  const itemB = { netAmount: Money.from('200.00'), taxAmount: Money.from('18.00'), taxRate: Rate.percent('9') };

  it('returns line snapshots when there is no discount', () => {
    const ref = invoiceReference([itemA, itemB], Money.from('0'));
    assert.equal(ref.net.toWire(), '300.00');
    assert.equal(ref.tax.toWire(), '31.00');
    assert.equal(ref.gross.toWire(), '331.00');
    assert.equal(ref.lines.length, 2);
  });

  it('keeps net + tax identical to gross when discount is applied', () => {
    const ref = invoiceReference([itemA, itemB], Money.from('10.00'));
    assert.equal(ref.gross.toWire(), '321.00');
    assert.equal(ref.net.plus(ref.tax).toWire(), '321.00');
    assert.equal(ref.lines.length, 2);
    assert.equal(Money.sum(ref.lines.map((l) => l.gross)).toWire(), '321.00');
  });

  it('rejects negative or over-total discount', () => {
    assert.throws(
      () => invoiceReference([itemA, itemB], Money.from('-1.00')),
      (e: unknown) => e instanceof MoneyError && e.code === 'NEGATIVE_NOT_ALLOWED',
    );
    assert.throws(
      () => invoiceReference([itemA, itemB], Money.from('400.00')),
      (e: unknown) => e instanceof MoneyError && e.code === 'OUT_OF_RANGE',
    );
  });

  it('handles full discount and all-zero orders', () => {
    const full = invoiceReference([itemA, itemB], Money.from('331.00'));
    assert.equal(full.net.toWire(), '0.00');
    assert.equal(full.tax.toWire(), '0.00');
    assert.equal(full.gross.toWire(), '0.00');

    const empty = invoiceReference([], Money.from('0'));
    assert.equal(empty.gross.toWire(), '0.00');
    assert.deepEqual(empty.lines, []);

    const zeroItem = { netAmount: Money.from('0'), taxAmount: Money.from('0'), taxRate: Rate.percent('13') };
    const zero = invoiceReference([zeroItem], Money.from('0'));
    assert.equal(zero.net.toWire(), '0.00');
    assert.equal(zero.gross.toWire(), '0.00');
    assert.equal(zero.lines.length, 1);
  });
});

describe('Money.sum', () => {
  it('sums money values', () => {
    assert.equal(Money.sum([]).toWire(), '0.00');
    assert.equal(Money.sum([Money.from('1.10'), Money.from('2.20')]).toWire(), '3.30');
  });
});
