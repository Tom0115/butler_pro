import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MoneyDecimal } from './decimal.js';
import { MoneyError } from './errors.js';
import {
  cmpDecimal,
  exactMoney,
  exactQuantity,
  exactRate,
  negateQuantity,
  roundMoney,
  subMoney,
  sumMoney,
} from './values.js';
import {
  allocate,
  discountPrice,
  discountRateOf,
  invoiceReference,
  lineAmount,
  taxOf,
} from './formula.js';
import { cents, centsText, makeRng, roundHalfUpDiv } from './test-support.js';

const N = 30000;
const HEAVY_N = 6000;
const MAX_CENTS = 999999999999n;

function throwsCode(code: string, fn: () => unknown): void {
  assert.throws(fn, (e: unknown) => e instanceof MoneyError && e.code === code);
}

function pickCents(rng: () => number, maxCents: bigint): bigint {
  return BigInt(Math.floor(rng() * Number(maxCents + 1n)));
}

function pickRate(rng: () => number): string {
  return centsText(BigInt(Math.floor(rng() * 10001)));
}

function pickSignedCents(rng: () => number, maxCents: bigint): bigint {
  const value = pickCents(rng, maxCents);
  return rng() < 0.5 ? value : -value;
}

function pickScaleText(rng: () => number): string {
  const whole = Math.floor(rng() * 10000000000);
  const frac = Math.floor(rng() * 9991);
  return `${rng() < 0.5 ? '' : '-'}${whole}.${frac.toString().padStart(4, '0')}`;
}

describe('有理数对拍', () => {
  it('discountPrice ≡ half-up(单价分 × 率分 ÷ 10000)', () => {
    const rng = makeRng(20261206);
    for (let i = 0; i < N; i++) {
      const price = centsText(pickCents(rng, MAX_CENTS));
      const rate = pickRate(rng);
      assert.equal(
        cents(discountPrice(price, rate)),
        roundHalfUpDiv(cents(price) * cents(rate), 10000n),
        `${price} × ${rate}`,
      );
    }
  });

  it('taxOf ≡ half-up(净额分 × 率分 ÷ 10000)，负净额随符号', () => {
    const rng = makeRng(4321);
    for (let i = 0; i < N; i++) {
      const net = centsText(pickSignedCents(rng, MAX_CENTS));
      const rate = pickRate(rng);
      assert.equal(
        cents(taxOf(net, rate)),
        roundHalfUpDiv(cents(net) * cents(rate), 10000n),
        `${net} × ${rate}`,
      );
    }
  });

  it('lineAmount ≡ half-up(单价分 × 数量分 ÷ 100)', () => {
    const rng = makeRng(777);
    for (let i = 0; i < N; i++) {
      const price = centsText(pickCents(rng, 9999999n));
      const qty = centsText(pickCents(rng, 999999n));
      assert.equal(
        cents(lineAmount(price, qty)),
        roundHalfUpDiv(cents(price) * cents(qty), 100n),
        `${price} × ${qty}`,
      );
    }
  });

  it('discountRateOf ≡ half-up(折后分 × 10000 ÷ 折前分)', () => {
    const rng = makeRng(99);
    for (let i = 0; i < N; i++) {
      const preCents = 1n + pickCents(rng, 100000000n);
      const finCents = pickCents(rng, preCents - 1n);
      const pre = centsText(preCents);
      const fin = centsText(finCents);
      assert.equal(
        cents(discountRateOf(pre, fin)),
        roundHalfUpDiv(finCents * 10000n, preCents),
        `${fin} ÷ ${pre}`,
      );
    }
  });

  it('inclusiveSplit 净额 ≡ half-up(净价税分 × 10000 ÷ (10000 + 率分))', () => {
    const rng = makeRng(123);
    for (let i = 0; i < HEAVY_N; i++) {
      const grossCents = 1n + pickCents(rng, 10000000n);
      const rate = pickRate(rng);
      const ref = invoiceReference(
        [{ netAmount: centsText(grossCents), taxAmount: '0.00', taxRate: rate }],
        '0.01',
      );
      assert.equal(
        cents(ref.lines[0]!.net),
        roundHalfUpDiv((grossCents - 1n) * 10000n, 10000n + cents(rate)),
        `${centsText(grossCents)} 税率 ${rate}`,
      );
    }
  });

  it('恰好半分时远离零进位（临界点定点）', () => {
    assert.equal(discountPrice('0.50', '1.00'), '0.01');
    assert.equal(taxOf('1.00', '0.50'), '0.01');
    assert.equal(taxOf('-1.00', '0.50'), '-0.01');
    assert.equal(lineAmount('0.15', '0.10'), '0.02');
    assert.equal(discountRateOf('200.00', '0.01'), '0.01');
    const ref = invoiceReference(
      [{ netAmount: '0.02', taxAmount: '0.00', taxRate: '100' }],
      '0.01',
    );
    assert.equal(ref.lines[0]!.net, '0.01');
    assert.equal(ref.lines[0]!.tax, '0.00');
  });

  it('invoiceReference 多行恒等：net + tax ≡ gross ≡ Σ行 ≡ 折前合计 − 优惠', () => {
    const rng = makeRng(555);
    for (let i = 0; i < 400; i++) {
      const count = 1 + Math.floor(rng() * 40);
      const items = Array.from({ length: count }, () => ({
        netAmount: centsText(pickCents(rng, 100000000n)),
        taxAmount: centsText(pickCents(rng, 10000000n)),
        taxRate: pickRate(rng),
      }));
      const grosses = items.map((item) => sumMoney([item.netAmount, item.taxAmount]));
      const total = sumMoney(grosses);
      const discount = centsText(pickCents(rng, cents(total)));
      const ref = invoiceReference(items, discount);
      assert.equal(ref.gross, subMoney(total, discount));
      assert.equal(sumMoney([ref.net, ref.tax]), ref.gross);
      assert.equal(sumMoney(ref.lines.map((line) => line.gross)), ref.gross);
      for (const line of ref.lines) assert.equal(sumMoney([line.net, line.tax]), line.gross);
    }
  });
});

describe('不变量', () => {
  it('加后减还原：sub(sum(a, b), b) ≡ a', () => {
    const rng = makeRng(11);
    for (let i = 0; i < N; i++) {
      const a = centsText(pickCents(rng, 500000000000n));
      const b = centsText(pickCents(rng, 499999999999n));
      assert.equal(subMoney(sumMoney([a, b]), b), a);
    }
  });

  it('取负对合：neg(neg(a)) ≡ a', () => {
    const rng = makeRng(22);
    for (let i = 0; i < N; i++) {
      const a = centsText(pickSignedCents(rng, MAX_CENTS));
      assert.equal(negateQuantity(negateQuantity(a)), a);
    }
  });

  it('舍入幂等：round(round(x)) ≡ round(x)', () => {
    const rng = makeRng(33);
    for (let i = 0; i < N; i++) {
      const once = roundMoney(pickScaleText(rng));
      assert.equal(roundMoney(once), once);
    }
  });

  it('舍入单调：a ≤ b ⇒ round(a) ≤ round(b)', () => {
    const rng = makeRng(44);
    for (let i = 0; i < N; i++) {
      const first = pickScaleText(rng);
      const second = pickScaleText(rng);
      const [low, high] = cmpDecimal(first, second) <= 0 ? [first, second] : [second, first];
      assert.ok(cmpDecimal(roundMoney(low), roundMoney(high)) <= 0, `${low} ≤ ${high}`);
    }
  });

  it('canonical 往返：exactMoney(t) ≡ t，且出口恒为两位定点', () => {
    const rng = makeRng(55);
    for (let i = 0; i < N; i++) {
      const t = centsText(pickSignedCents(rng, MAX_CENTS));
      assert.equal(exactMoney(t), t);
      assert.equal(exactQuantity(t), t);
      assert.match(t, /^-?\d+\.\d{2}$/);
    }
  });

  it('零输入经任何公式出口都是 0.00，不出负零', () => {
    const zeros = [
      taxOf('-0.00', '13'),
      taxOf('-1.00', '0'),
      lineAmount('-0.00', '5'),
      lineAmount('3.00', '-0.00'),
      discountPrice('-0.00', '50'),
      subMoney('0.00', '0.00'),
      sumMoney(['-0.00', '0.00']),
      roundMoney('-0.004'),
      exactRate('-0.00'),
    ];
    for (const value of zeros) assert.equal(value, '0.00');
  });
});

describe('折扣率往返', () => {
  it('单价不足 100 元时折扣率必能还原折后价', () => {
    const rng = makeRng(20261207);
    for (let i = 0; i < N; i++) {
      const pre = centsText(BigInt(1 + Math.floor(rng() * 9999)));
      const fin = centsText(BigInt(Math.floor(rng() * (Number(cents(pre)) + 1))));
      assert.equal(discountPrice(pre, discountRateOf(pre, fin)), fin, `pre=${pre} fin=${fin}`);
    }
  });

  it('100 元起存在无法还原的折后价，折扣率是有损派生值', () => {
    const rng = makeRng(20261208);
    let lossy = 0;
    for (let i = 0; i < N; i++) {
      const pre = centsText(BigInt(10000 + Math.floor(rng() * 90000)));
      const fin = centsText(BigInt(Math.floor(rng() * (Number(cents(pre)) + 1))));
      if (discountPrice(pre, discountRateOf(pre, fin)) !== fin) lossy++;
    }
    assert.ok(lossy > (N * 2) / 3, `lossy=${lossy}`);
  });
});

describe('allocate 余量分配', () => {
  it('余量按小数降序逐份补一分，同小数按下标，零权重不参与', () => {
    assert.deepEqual(allocate('0.02', ['1', '1', '1']), ['0.01', '0.01', '0.00']);
    assert.deepEqual(allocate('0.03', ['1', '1', '1']), ['0.01', '0.01', '0.01']);
    assert.deepEqual(allocate('0.03', ['0', '1', '1', '0', '1']), [
      '0.00',
      '0.01',
      '0.01',
      '0.00',
      '0.01',
    ]);
    assert.deepEqual(allocate('1.00', ['1', '2', '3', '0']), ['0.17', '0.33', '0.50', '0.00']);
    assert.deepEqual(allocate('0.01', ['0.01', '0.01']), ['0.01', '0.00']);
  });

  it('份额不超过自身权重，总额被分完', () => {
    const rng = makeRng(66);
    for (let i = 0; i < 2000; i++) {
      const count = 2 + Math.floor(rng() * 20);
      const weights = Array.from({ length: count }, () => centsText(pickCents(rng, 1000000n)));
      const total = centsText(pickCents(rng, cents(sumMoney(weights))));
      const parts = allocate(total, weights);
      assert.equal(sumMoney(parts), total);
      parts.forEach((part, index) => assert.ok(cmpDecimal(part, weights[index]!) <= 0));
    }
  });
});

describe('量级护栏与外部 Decimal 实例', () => {
  it('行金额超 decimal(12,2) 上界抛 OUT_OF_RANGE，恰好等于上界放行', () => {
    throwsCode('OUT_OF_RANGE', () => lineAmount('9999999999.99', '2'));
    throwsCode('OUT_OF_RANGE', () => taxOf('10000000000.00', '100'));
    assert.equal(taxOf('9999999999.99', '100'), '9999999999.99');
    throwsCode('OUT_OF_RANGE', () => sumMoney(['9999999999.99', '0.01']));
    throwsCode('SCALE_EXCEEDED', () => sumMoney(['1.00', '2.345']));
  });

  it('外部低精度实例经归一后与文本入参同值同口径', () => {
    const Low = MoneyDecimal.clone({ precision: 6 });
    assert.equal(exactMoney(new Low('12.30')), '12.30');
    assert.equal(exactQuantity(new Low('-0.00')), '0.00');
    assert.equal(exactRate(new Low('13.50')), '13.50');
    assert.equal(cmpDecimal(new Low('1.5'), '1.50'), 0);
    assert.equal(lineAmount(new Low('999999999.99'), '3'), '2999999999.97');
    throwsCode('SCALE_EXCEEDED', () => exactMoney(new Low('0.005')));
    throwsCode('SCALE_EXCEEDED', () => exactMoney(new Low('1e-7')));
    throwsCode('OUT_OF_RANGE', () => lineAmount(new Low('9999999999.99'), '9999999999.99'));
  });
});
