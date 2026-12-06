import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  MoneyDecimal,
  discountRateOf as kernelDiscountRateOf,
  invoiceReference as kernelInvoiceReference,
  lineAmount,
  roundMoney,
  splitOrderDiscount,
  taxOf,
} from '@butler/money-kernel';
import {
  clampRateText,
  cmpMoney,
  discountPriceText,
  discountRateOf,
  invoiceReference,
  lineAmountText,
  modText,
  moneyText,
  normalizeRateInput,
  ratioPriceText,
  splitOrderDiscountText,
  subText,
  sumText,
  taxText,
  tryMoneyText,
} from './money.js';

/**
 * 客户端适配层 ≡ 服务端内核（2026-10-22 审计）。
 *
 * ## 为什么需要这个文件
 * `client/src/utils/money.ts` 直调内核公式（lineAmountRaw / taxOfRaw /
 * applyDiscountRateRaw），口径同源；它外包了一层"宽容入参"（非法/空输入归 0
 * 而非 fail-fast），本测试钉死的是这层适配不偷偷改数——它决定开单页预览价，
 * "预览 ≠ 落库"的表现是用户看到 33.33、单据存成 33.34，且只在特定数字上出现。
 *
 * 所以这里用固定种子随机对拍：**合法输入上两边必须逐分一致**。
 * 非法输入的宽松/严格差异是有意的（见各函数注释），单独断言，不混进对拍。
 *
 * 一旦此测试红了，说明适配层与内核已经漂移——按内核为准改客户端，别反过来。
 */

/** 线性同余伪随机（固定种子，失败时可复现） */
function makeRand(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return s / 2147483648;
  };
}

/** 随机金额：0 ~ maxCents 分，两位小数文本 */
function randMoney(rand: () => number, maxCents = 1_000_000): string {
  return (Math.round(rand() * maxCents) / 100).toFixed(2);
}

/** 随机数量：0 ~ 9999 的两位小数 */
function randQty(rand: () => number): string {
  return (Math.round(rand() * 999900) / 100).toFixed(2);
}

/** 与内核同口径的参考实现（直接调内核，作为唯一真值） */

describe('客户端 money.ts ≡ 内核（合法输入逐分一致）', () => {
  it('行金额：lineAmountText ≡ kernel.lineAmount（500 组含小数数量）', () => {
    const rand = makeRand(20261022);
    for (let i = 0; i < 500; i++) {
      const price = randMoney(rand);
      const qty = randQty(rand);
      assert.equal(
        lineAmountText(price, qty),
        lineAmount(price, qty),
        `price=${price} qty=${qty}`,
      );
    }
  });

  it('行税额：taxText ≡ kernel.taxOf（500 组，税率取候选与自由值）', () => {
    const rand = makeRand(20261023);
    const rates = ['0', '1', '3', '6', '9', '13', '13.5', '16', '100'];
    for (let i = 0; i < 500; i++) {
      const amount = randMoney(rand, 500_000);
      const rate = rates[Math.floor(rand() * rates.length)]!;
      assert.equal(
        taxText(amount, rate),
        taxOf(amount, rate),
        `amount=${amount} rate=${rate}`,
      );
    }
  });

  it('折扣价：discountPriceText ≡ 内核 round2(单价×折扣率/100)（500 组）', () => {
    const rand = makeRand(20261024);
    for (let i = 0; i < 500; i++) {
      const price = randMoney(rand);
      const rate = (Math.round(rand() * 10000) / 100).toFixed(2);
      const expected = roundMoney(new MoneyDecimal(price).times(rate).div(100));
      assert.equal(discountPriceText(price, rate), expected, `price=${price} rate=${rate}`);
    }
  });

  it('折扣率反算：discountRateOf ≡ kernel.discountRateOf（500 组）', () => {
    const rand = makeRand(20261027);
    for (let i = 0; i < 500; i++) {
      const pre = randMoney(rand);
      const fin = randMoney(rand);
      assert.equal(
        discountRateOf(pre, fin),
        kernelDiscountRateOf(pre, fin),
        `pre=${pre} fin=${fin}`,
      );
    }
  });

  it('合计：sumText ≡ Σ 后 round2（500 组，1~5 行）', () => {
    const rand = makeRand(20261025);
    for (let i = 0; i < 500; i++) {
      const n = 1 + Math.floor(rand() * 5);
      const vals = Array.from({ length: n }, () => randMoney(rand, 300_000));
      const expected = roundMoney(
        vals.reduce((acc, v) => acc.plus(new MoneyDecimal(v)), new MoneyDecimal(0)),
      );
      assert.equal(sumText(...vals), expected, `vals=${vals.join(',')}`);
    }
  });

  it('差值：subText ≡ round2(a−b)（500 组）', () => {
    const rand = makeRand(20261026);
    for (let i = 0; i < 500; i++) {
      const a = randMoney(rand);
      const b = randMoney(rand);
      const expected = roundMoney(new MoneyDecimal(a).minus(new MoneyDecimal(b)));
      assert.equal(subText(a, b), expected, `a=${a} b=${b}`);
    }
  });

  it('整单优惠拆分：splitOrderDiscountText ≡ kernel.splitOrderDiscount（500 组，含超折前）', () => {
    const rand = makeRand(20261206);
    for (let i = 0; i < 500; i++) {
      const gross = randMoney(rand, 300_000);
      const discount = randMoney(rand, 600_000);
      assert.deepEqual(
        splitOrderDiscountText(gross, discount),
        splitOrderDiscount(gross, discount),
        `gross=${gross} discount=${discount}`,
      );
    }
  });

  it('开票参考：invoiceReference ≡ kernel.invoiceReference（300 单，1~5 行）', () => {
    const rand = makeRand(20261207);
    for (let i = 0; i < 300; i++) {
      const items = Array.from({ length: 1 + Math.floor(rand() * 5) }, () => ({
        amount: randMoney(rand, 100_000),
        taxAmount: randMoney(rand, 10_000),
        taxRate: (Math.round(rand() * 10000) / 100).toFixed(2),
      }));
      const discount = randMoney(rand, 600_000);
      const kernelItems = items.map(({ amount, ...rest }) => ({ ...rest, netAmount: amount }));
      assert.deepEqual(
        invoiceReference(items, discount),
        kernelInvoiceReference(kernelItems, discount),
      );
    }
  });
});

describe('客户端 dec 归一外部 Decimal 实例（与服务端同款加固）', () => {
  it('precision-6 外部实例经客户端归一后不再丢尾数（差 2 分）', () => {
    // 选 precision-6 而非 20：让"丢尾数"发生在**不触发 guard2**的量级上，
    // 这样才能观察到"错值被当成合法金额用下去"——正是最危险的形态。
    const Low6 = MoneyDecimal.clone({ precision: 6 });
    const foreign = new Low6('123.456');
    // 低精度实例自己做乘法：15241.4（.38 之后的精度已丢）
    assert.equal(foreign.times('123.456').toFixed(), '15241.4');
    // 归一后（客户端 moneyText 内部就是这条路）：15241.38
    assert.equal(lineAmountText(foreign as unknown as number, '123.456'), '15241.38');
  });

  it('外部低精度实例参与运算时精度被归一（乘法尾数不丢）', () => {
    const Low = MoneyDecimal.clone({ precision: 20 });
    // 直接对比：低精度实例自身乘法 vs 经内核归一后的乘法
    const raw = new Low('9999999999.99').times('9999999999.99').toFixed();
    const normalized = new MoneyDecimal(new Low('9999999999.99').toString())
      .times('9999999999.99')
      .toFixed();
    assert.equal(raw, '99999999999800000000'); // 低精度丢尾数（这就是要避免的）
    assert.equal(normalized, '99999999999800000000.0001'); // 归一后精确
  });
});

describe('客户端录入归一件（率与金额文本，页面禁止自写舍入）', () => {
  it('normalizeRateInput：合法文本量化到两位 half-up，空与非数拒绝', () => {
    assert.equal(normalizeRateInput('85.5'), '85.50');
    assert.equal(normalizeRateInput(' 13 '), '13.00');
    assert.equal(normalizeRateInput('1.005'), '1.01');
    assert.equal(normalizeRateInput('-5'), '-5.00');
    assert.equal(normalizeRateInput('-0.001'), '0.00');
    for (const bad of ['', '   ', 'abc', '1e3', '13%', '.5', '5.', '-', '１２']) {
      assert.equal(normalizeRateInput(bad), null, bad);
    }
  });

  it('clampRateText：量化后钳进 [min, max]，非法回 fallback，出口恒两位', () => {
    const clamp = (v: unknown): string => clampRateText(v, '0.00', '100.00', '100.00');
    assert.equal(clamp('85.5'), '85.50');
    assert.equal(clamp('1.005'), '1.01');
    assert.equal(clamp('-5'), '0.00');
    assert.equal(clamp('120'), '100.00');
    assert.equal(clamp('-0.001'), '0.00');
    assert.equal(clamp('100.004'), '100.00');
    assert.equal(clamp(85.5), '85.50');
    assert.equal(clampRateText('85.5', '0.00', '100.00', '0.00'), '85.50');
    for (const bad of ['', '  ', 'abc', '1e3', null, undefined, {}]) {
      assert.equal(clamp(bad), '100.00', String(bad));
    }
  });

  it('tryMoneyText：合法入参与 moneyText 同值，非法/空/非有限数返回 null', () => {
    assert.equal(tryMoneyText('12.3'), '12.30');
    assert.equal(tryMoneyText('1.005'), '1.01');
    assert.equal(tryMoneyText('-0.001'), '0.00');
    assert.equal(tryMoneyText(-0), '0.00');
    assert.equal(tryMoneyText(new MoneyDecimal('-0.004')), '0.00');
    for (const bad of [
      '',
      'abc',
      '1e3',
      ' 1.00 ',
      null,
      undefined,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
    ]) {
      assert.equal(tryMoneyText(bad), null, String(bad));
      assert.equal(moneyText(bad), '0.00', String(bad));
    }
  });

  it('tryMoneyText 与 moneyText 随机对拍：非 null 即逐位一致', () => {
    const rand = makeRand(20261208);
    for (let i = 0; i < 2000; i++) {
      const v =
        i % 2 === 0
          ? randMoney(rand, 10_000_000)
          : Math.round(rand() * 1e12) / 100 - 5e9;
      const text = tryMoneyText(v);
      assert.notEqual(text, null, `v=${String(v)}`);
      assert.equal(text, moneyText(v), `v=${String(v)}`);
    }
  });
});

describe('客户端宽松语义（有意与内核不同，锁住边界）', () => {
  it('非法/空输入归 0（内核会 fail-fast，客户端面向预览必须不崩）', () => {
    assert.equal(moneyText('abc'), '0.00');
    assert.equal(moneyText(null), '0.00');
    assert.equal(moneyText(undefined), '0.00');
    assert.equal(moneyText(Number.NaN), '0.00');
  });

  it('税率越界/非法归 0（内核会抛错）——预览不崩，但落库端有 zod 把关', () => {
    assert.equal(taxText('100', '150'), '0.00');
    assert.equal(taxText('100', '-1'), '0.00');
    assert.equal(taxText('100', 'abc'), '0.00');
  });

  it('比较与符号判断精确（不走浮点）', () => {
    assert.equal(cmpMoney('0.1', '0.10'), 0);
    assert.equal(cmpMoney('0.1', '0.2'), -1);
    assert.equal(cmpMoney('2', '10'), -1);
    assert.equal(subText('0.3', '0.1'), '0.20');
  });

  it('抹零与占比折算（退货默认价场景）', () => {
    assert.equal(modText('12.34', '0.1'), '0.04'); // 抹到角：零头 0.04
    assert.equal(modText('12.34', '1'), '0.34'); // 抹到元：零头 0.34
    assert.equal(modText('12.34', '0'), '0.00'); // 除数 0 → 零头为 0（不抹）
    assert.equal(ratioPriceText('10', '50', '100'), '5.00');
    assert.equal(ratioPriceText('10', '1', '0'), '10.00'); // 分母 ≤0 → 原价
  });

  it('折扣率反算钳制在 0–100（canonical 文本出口）', () => {
    assert.equal(discountRateOf('100', '50'), '50.00');
    assert.equal(discountRateOf('0', '50'), '100.00');
    assert.equal(discountRateOf('100', '200'), '100.00');
    assert.equal(discountRateOf('100', '0'), '0.00');
    assert.equal(discountRateOf('100', '-10'), '0.00');
  });

  it('整单优惠拆分的宽容边界：空/负归 0、超折前钳到折前、超量级封顶，预览不抛', () => {
    assert.deepEqual(splitOrderDiscountText(null, null), {
      gross: '0.00',
      discount: '0.00',
      net: '0.00',
    });
    assert.deepEqual(splitOrderDiscountText('100', '-5'), {
      gross: '100.00',
      discount: '0.00',
      net: '100.00',
    });
    assert.deepEqual(splitOrderDiscountText('100.004', '150'), {
      gross: '100.00',
      discount: '100.00',
      net: '0.00',
    });
    assert.deepEqual(splitOrderDiscountText('9999999999999', '1'), {
      gross: '9999999999.99',
      discount: '1.00',
      net: '9999999998.99',
    });
  });

  it('开票参考的宽容边界：非法/负值归 0、越界税率按 0、超折前钳到应收 0，预览不抛', () => {
    const ref = invoiceReference(
      [
        { amount: 'abc', taxAmount: null, taxRate: '150' },
        { amount: '-5.00', taxAmount: '0.135', taxRate: 'abc' },
      ],
      '-1',
    );
    assert.deepEqual(ref, {
      net: '0.00',
      tax: '0.14',
      gross: '0.14',
      lines: [
        { net: '0.00', tax: '0.00', gross: '0.00' },
        { net: '0.00', tax: '0.14', gross: '0.14' },
      ],
    });
    const clamped = invoiceReference(
      [{ amount: '100.00', taxAmount: '13.00', taxRate: '13' }],
      '500',
    );
    assert.deepEqual(
      { net: clamped.net, tax: clamped.tax, gross: clamped.gross },
      { net: '0.00', tax: '0.00', gross: '0.00' },
    );
  });
});
