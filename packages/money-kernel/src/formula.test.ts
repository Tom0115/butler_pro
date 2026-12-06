import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MoneyDecimal } from './decimal.js';
import { MoneyError } from './errors.js';
import {
  allocate,
  discountPrice,
  discountRateOf,
  invoiceReference,
  lineAmount,
  reconcileDiscountRate,
  splitOrderDiscount,
  taxOf,
} from './formula.js';
import { sumMoney, subMoney, cmpDecimal } from './values.js';
import { centsText, makeRng } from './test-support.js';

function throwsCode(code: string, fn: () => unknown): void {
  assert.throws(fn, (e: unknown) => e instanceof MoneyError && e.code === code);
}

describe('discountPrice', () => {
  it('rounds price times discount percent at the discount boundary', () => {
    assert.equal(discountPrice('100.00', '88'), '88.00');
    assert.equal(discountPrice('100.00', '100'), '100.00');
    assert.equal(discountPrice('100.00', '0'), '0.00');
    assert.equal(discountPrice('10000.00', '0.01'), '1.00');
    assert.equal(discountPrice('100.00', '27.7'), '27.70');
  });

  it('rejects out-of-range and over-scale rates', () => {
    throwsCode('RATE_OUT_OF_RANGE', () => discountPrice('100.00', '-0.01'));
    throwsCode('RATE_OUT_OF_RANGE', () => discountPrice('100.00', '100.01'));
    throwsCode('RATE_OUT_OF_RANGE', () => discountPrice('100.00', '-1'));
    throwsCode('SCALE_EXCEEDED', () => discountPrice('100.00', '88.888'));
  });
});

describe('discountRateOf', () => {
  it('derives two-decimal half-up discount rate within 0–100', () => {
    assert.equal(discountRateOf('100.00', '50.00'), '50.00');
    assert.equal(discountRateOf('300.00', '100.00'), '33.33');
    assert.equal(discountRateOf('1000.00', '333.33'), '33.33');
    assert.equal(discountRateOf('100.00', '0.00'), '0.00');
    assert.equal(discountRateOf('0.00', '0.00'), '100.00');
    assert.equal(discountRateOf('0.00', '50.00'), '100.00');
    assert.equal(discountRateOf('100.00', '120.00'), '100.00');
  });

  it('rejects negative prices', () => {
    throwsCode('NEGATIVE_NOT_ALLOWED', () => discountRateOf('-1.00', '0.00'));
    throwsCode('NEGATIVE_NOT_ALLOWED', () => discountRateOf('10.00', '-1.00'));
  });

  it('is a lossy derivation: a stored rate must never recompute the final price', () => {
    assert.equal(discountRateOf('99.99', '50.01'), '50.02');
    assert.equal(discountPrice('99.99', '50.02'), '50.01');
    assert.equal(discountRateOf('300.00', '100.00'), '33.33');
    assert.equal(discountPrice('300.00', '33.33'), '99.99');
    assert.equal(discountRateOf('1000.00', '333.33'), '33.33');
    assert.equal(discountPrice('1000.00', '33.33'), '333.30');
  });
});

describe('reconcileDiscountRate', () => {
  it('preserves client rate when forward equation matches', () => {
    assert.equal(reconcileDiscountRate('1.00', '0.86', '85.5'), '85.50');
    assert.equal(reconcileDiscountRate('100.00', '88.00', '88'), '88.00');
    assert.equal(reconcileDiscountRate('100.00', '0.00', '0'), '0.00');
  });

  it('derives rate when final price was edited directly or client rate is forged', () => {
    assert.equal(reconcileDiscountRate('300.00', '100.00', '33.33'), '33.33');
    assert.equal(reconcileDiscountRate('1000.00', '333.33', '33.33'), '33.33');
    assert.equal(reconcileDiscountRate('100.00', '100.00', '1.00'), '100.00');
    assert.equal(reconcileDiscountRate('100.00', '0.00', '50.00'), '0.00');
    assert.equal(reconcileDiscountRate('0.00', '0.00', '80.00'), '100.00');
  });

  it('rejects final price above pre-discount price as a rule violation, not a value-range error', () => {
    throwsCode('RULE_VIOLATION', () => reconcileDiscountRate('100.00', '120.00', '100.00'));
    assert.throws(
      () => reconcileDiscountRate('100.00', '120.00', '100.00'),
      (e: unknown) =>
        e instanceof MoneyError && e.message === '折后单价不能高于折前单价: 120 > 100',
    );
    throwsCode('NEGATIVE_NOT_ALLOWED', () => reconcileDiscountRate('-1.00', '0.00', '100.00'));
    throwsCode('NEGATIVE_NOT_ALLOWED', () => reconcileDiscountRate('10.00', '-1.00', '100.00'));
    throwsCode('RATE_OUT_OF_RANGE', () => reconcileDiscountRate('100.00', '80.00', '101.00'));
    throwsCode('SCALE_EXCEEDED', () => reconcileDiscountRate('100.00', '80.00', '80.001'));
  });
});

describe('lineAmount', () => {
  it('rounds price times quantity', () => {
    assert.equal(lineAmount('99.99', '3'), '299.97');
    assert.equal(lineAmount('12.80', '0.5'), '6.40');
    assert.equal(lineAmount('0.15', '0.10'), '0.02');
  });
});

describe('taxOf', () => {
  it('rounds net times tax percent and keeps sign', () => {
    assert.equal(taxOf('100.00', '13'), '13.00');
    assert.equal(taxOf('100.00', '0'), '0.00');
    assert.equal(taxOf('-100.00', '13'), '-13.00');
  });

  it('rejects out-of-range rates', () => {
    throwsCode('RATE_OUT_OF_RANGE', () => taxOf('100.00', '150'));
    throwsCode('RATE_OUT_OF_RANGE', () => taxOf('100.00', '-1'));
  });

  it('labels the out-of-range message by domain (single rate validator)', () => {
    assert.throws(
      () => taxOf('100.00', '150'),
      (e: unknown) => e instanceof MoneyError && e.message === '税率须在 0–100 之间: 150',
    );
    assert.throws(
      () => discountPrice('100.00', '150'),
      (e: unknown) => e instanceof MoneyError && e.message === '折扣率须在 0–100 之间: 150',
    );
    throwsCode('SCALE_EXCEEDED', () => taxOf('100.00', '13.456'));
    throwsCode('SCALE_EXCEEDED', () => reconcileDiscountRate('100.00', '80.00', '80.001'));
  });
});

describe('splitOrderDiscount', () => {
  it('splits gross into discount and net', () => {
    const normal = splitOrderDiscount('113.00', '10.00');
    assert.deepEqual(normal, { gross: '113.00', discount: '10.00', net: '103.00' });
    const zero = splitOrderDiscount('100.00', '0');
    assert.equal(zero.net, '100.00');
  });

  it('clamps a discount above gross to gross instead of rejecting', () => {
    assert.deepEqual(splitOrderDiscount('100.00', '150.00'), {
      gross: '100.00',
      discount: '100.00',
      net: '0.00',
    });
    assert.deepEqual(splitOrderDiscount('0', '10'), {
      gross: '0.00',
      discount: '0.00',
      net: '0.00',
    });
  });

  it('rejects negative gross and negative discount', () => {
    throwsCode('NEGATIVE_NOT_ALLOWED', () => splitOrderDiscount('100.00', '-5.00'));
    throwsCode('NEGATIVE_NOT_ALLOWED', () => splitOrderDiscount('-1.00', '0'));
  });

  it('rejects non-canonical inputs instead of rounding them silently', () => {
    throwsCode('SCALE_EXCEEDED', () => splitOrderDiscount('100.00', '3.456'));
    throwsCode('SCALE_EXCEEDED', () => splitOrderDiscount('100.004', '1.00'));
    throwsCode('OUT_OF_RANGE', () => splitOrderDiscount('10000000000.00', '0'));
  });

  it('keeps gross - discount === net for every accepted input', () => {
    const rng = makeRng(808);
    for (let i = 0; i < 2000; i++) {
      const gross = centsText(1n + BigInt(Math.floor(rng() * 10000000)));
      const discount = centsText(BigInt(Math.floor(rng() * 12000000)));
      const split = splitOrderDiscount(gross, discount);
      assert.equal(subMoney(split.gross, split.discount), split.net);
      assert.ok(cmpDecimal(split.discount, '0') >= 0);
      assert.ok(cmpDecimal(split.discount, split.gross) <= 0);
    }
  });
});

describe('allocate', () => {
  it('conserves the total with largest remainder', () => {
    const parts = allocate('100.00', ['1', '1', '1']);
    assert.deepEqual(parts, ['33.34', '33.33', '33.33']);
    assert.equal(sumMoney(parts), '100.00');
  });

  it('gives zero share to a zero weight', () => {
    assert.deepEqual(allocate('10.00', ['0', '1']), ['0.00', '10.00']);
  });

  it('supports decimal weights', () => {
    assert.deepEqual(allocate('1.00', ['0.5', '0.5']), ['0.50', '0.50']);
  });

  it('handles zero total and a single weight', () => {
    assert.deepEqual(allocate('0', ['1', '2']), ['0.00', '0.00']);
    assert.deepEqual(allocate('100.00', ['7']), ['100.00']);
  });

  it('rejects negative total, negative weight, empty weights and all-zero weights', () => {
    throwsCode('NEGATIVE_NOT_ALLOWED', () => allocate('-1.00', ['1']));
    throwsCode('NEGATIVE_NOT_ALLOWED', () => allocate('1.00', ['-1']));
    throwsCode('INVALID_WEIGHT', () => allocate('1.00', []));
    throwsCode('INVALID_WEIGHT', () => allocate('1.00', ['0', '0']));
  });

  it('rejects weights with more than two decimals', () => {
    throwsCode('INVALID_WEIGHT', () => allocate('1.00', ['0.001']));
  });

  it('always conserves the total for random integer weights', () => {
    const rng = makeRng(2026);
    for (let i = 0; i < 300; i++) {
      const total = String(Math.floor(rng() * 100000)) + '.00';
      const count = 1 + Math.floor(rng() * 8);
      const weights: string[] = [];
      for (let j = 0; j < count; j++) weights.push(String(1 + Math.floor(rng() * 1000)));
      const parts = allocate(total, weights);
      assert.equal(sumMoney(parts), exactOf(total));
      for (const p of parts) assert.ok(!p.startsWith('-'));
    }
  });

  it('always conserves the total for random decimal weights and cent totals', () => {
    const rng = makeRng(777);
    for (let i = 0; i < 300; i++) {
      const totalCents = Math.floor(rng() * 10000000);
      const whole = Math.floor(totalCents / 100);
      const frac = totalCents % 100;
      const total = String(whole) + '.' + (frac < 10 ? '0' + String(frac) : String(frac));
      const count = 1 + Math.floor(rng() * 6);
      const weights: string[] = [];
      for (let j = 0; j < count; j++) {
        const wInt = 1 + Math.floor(rng() * 1000);
        const wFrac = Math.floor(rng() * 100);
        weights.push(String(wInt) + '.' + (wFrac < 10 ? '0' + String(wFrac) : String(wFrac)));
      }
      const parts = allocate(total, weights);
      assert.equal(sumMoney(parts), total);
      for (const p of parts) assert.ok(!p.startsWith('-'));
    }
  });
});

function exactOf(text: string): string {
  return new MoneyDecimal(text).toFixed(2);
}

describe('invoiceReference', () => {
  const itemA = { netAmount: '100.00', taxAmount: '13.00', taxRate: '13' };
  const itemB = { netAmount: '200.00', taxAmount: '18.00', taxRate: '9' };

  it('returns line snapshots when there is no discount', () => {
    const ref = invoiceReference([itemA, itemB], '0');
    assert.equal(ref.net, '300.00');
    assert.equal(ref.tax, '31.00');
    assert.equal(ref.gross, '331.00');
    assert.deepEqual(ref.lines[0], { net: '100.00', tax: '13.00', gross: '113.00' });
    assert.deepEqual(ref.lines[1], { net: '200.00', tax: '18.00', gross: '218.00' });
  });

  it('keeps net + tax identical to gross when discount is applied', () => {
    const ref = invoiceReference([itemA, itemB], '10.00');
    assert.equal(ref.gross, '321.00');
    assert.equal(sumMoney([ref.net, ref.tax]), '321.00');
    assert.equal(sumMoney(ref.lines.map((l) => l.gross)), '321.00');
    for (const line of ref.lines) {
      assert.equal(sumMoney([line.net, line.tax]), line.gross);
    }
  });

  it('rejects a negative discount and clamps an over-total one', () => {
    throwsCode('NEGATIVE_NOT_ALLOWED', () => invoiceReference([itemA, itemB], '-1.00'));
    const over = invoiceReference([itemA, itemB], '400.00');
    assert.deepEqual(
      { net: over.net, tax: over.tax, gross: over.gross },
      { net: '0.00', tax: '0.00', gross: '0.00' },
    );
    const zeroItem = { netAmount: '0.00', taxAmount: '0.00', taxRate: '13' };
    assert.deepEqual(invoiceReference([zeroItem], '5.00'), {
      net: '0.00',
      tax: '0.00',
      gross: '0.00',
      lines: [{ net: '0.00', tax: '0.00', gross: '0.00' }],
    });
    throwsCode('SCALE_EXCEEDED', () => invoiceReference([itemA], '10.005'));
  });

  it('validates every tax rate before branching on the discount', () => {
    for (const discount of ['0', '10.00']) {
      throwsCode('RATE_OUT_OF_RANGE', () =>
        invoiceReference([{ ...itemA, taxRate: '150' }], discount),
      );
      throwsCode('SCALE_EXCEEDED', () =>
        invoiceReference([{ ...itemA, taxRate: '13.456' }], discount),
      );
      throwsCode('INVALID_DECIMAL', () =>
        invoiceReference([{ ...itemA, taxRate: 'abc' }], discount),
      );
      throwsCode('RATE_OUT_OF_RANGE', () =>
        invoiceReference([itemA, { ...itemB, taxRate: '150' }], discount),
      );
    }
  });

  it('rejects non-canonical and negative line amounts in both branches', () => {
    for (const discount of ['0', '0.01']) {
      throwsCode('SCALE_EXCEEDED', () =>
        invoiceReference([{ netAmount: '1.005', taxAmount: '0.13', taxRate: '13' }], discount),
      );
      throwsCode('SCALE_EXCEEDED', () =>
        invoiceReference([{ netAmount: '1.00', taxAmount: '0.135', taxRate: '13' }], discount),
      );
      throwsCode('NEGATIVE_NOT_ALLOWED', () =>
        invoiceReference([{ netAmount: '-5.00', taxAmount: '0.00', taxRate: '13' }], discount),
      );
      throwsCode('NEGATIVE_NOT_ALLOWED', () =>
        invoiceReference(
          [itemA, { netAmount: '-5.00', taxAmount: '0.00', taxRate: '13' }],
          discount,
        ),
      );
    }
  });

  it('handles full discount, empty items and all-zero items', () => {
    const full = invoiceReference([itemA, itemB], '331.00');
    assert.equal(full.net, '0.00');
    assert.equal(full.tax, '0.00');
    assert.equal(full.gross, '0.00');

    const empty = invoiceReference([], '0');
    assert.deepEqual(empty, { net: '0.00', tax: '0.00', gross: '0.00', lines: [] });

    const zeroItem = { netAmount: '0', taxAmount: '0', taxRate: '13' };
    const zero = invoiceReference([zeroItem], '0');
    assert.equal(zero.net, '0.00');
    assert.equal(zero.gross, '0.00');
    assert.equal(zero.lines.length, 1);
  });

  it('keeps identity for random items and discounts', () => {
    const rng = makeRng(4321);
    for (let i = 0; i < 300; i++) {
      const count = 1 + Math.floor(rng() * 5);
      const items = Array.from({ length: count }, () => ({
        netAmount: String(Math.floor(rng() * 100000)) + '.00',
        taxAmount: String(Math.floor(rng() * 1000)) + '.00',
        taxRate: String(Math.floor(rng() * 26)),
      }));
      const grosses = items.map((it) => new MoneyDecimal(it.netAmount).plus(it.taxAmount).toFixed(2));
      const grossTotal = new MoneyDecimal(sumMoney(grosses));
      const discount = grossTotal.times(rng()).toDecimalPlaces(2).toFixed(2);
      const ref = invoiceReference(items, discount);
      assert.equal(sumMoney([ref.net, ref.tax]), ref.gross);
      assert.equal(ref.gross, new MoneyDecimal(grossTotal).minus(discount).toFixed(2));
      for (const line of ref.lines) {
        assert.equal(sumMoney([line.net, line.tax]), line.gross);
        assert.ok(!line.net.startsWith('-'));
        assert.ok(!line.tax.startsWith('-'));
      }
    }
  });
});
