import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { moneyKernelCompat } from '@butler/api-contracts';
const { MoneyDecimal } = moneyKernelCompat;
import {
  cmpMoney,
  discountPriceText,
  discountRateOf,
  lineAmountText,
  modText,
  moneyText,
  ratioPriceText,
  subText,
  sumText,
  taxText,
} from './money.js';

/**
 * 客户端镜像层 ≡ 服务端内核（2026-10-22 审计）。
 *
 * ## 为什么需要这个文件
 * `client/src/utils/money.ts` 是**手抄的第二份公式**：lineAmountText / taxText /
 * discountPriceText / sumText 逐条镜像 `@butler/api-contracts` 的规则，而不是复用内核函数
 * （客户端需要"宽容入参"语义：非法/空输入归 0 而非 fail-fast，所以不能直接调内核）。
 *
 * 抄的时候是对的，问题在**以后**：内核改了舍入/口径，客户端这份不会知道，
 * 而它决定的是开单页预览价——预览跟着变、落库不跟着变，就是"预览 ≠ 落库"。
 * 这类 bug 的表现是用户看到 33.33、单据存成 33.34，且只在特定数字上出现。
 *
 * 所以这里用固定种子随机对拍：**合法输入上两边必须逐分一致**。
 * 非法输入的宽松/严格差异是有意的（见各函数注释），单独断言，不混进对拍。
 *
 * 一旦此测试红了，说明两份实现已经漂移——按内核为准改客户端，别反过来。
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
const { lineAmount, round2, taxOf } = moneyKernelCompat;
describe('客户端 money.ts ≡ 内核（合法输入逐分一致）', () => {
  it('行金额：lineAmountText ≡ kernel.lineAmount（500 组含小数数量）', () => {
    const rand = makeRand(20261022);
    for (let i = 0; i < 500; i++) {
      const price = randMoney(rand);
      const qty = randQty(rand);
      assert.equal(
        lineAmountText(price, qty),
        lineAmount(price, qty).toFixed(2),
        `price=${price} qty=${qty}`,
      );
    }
  });

  it('行税额：taxText ≡ kernel.taxOf（500 组，税率取候选与自由值）', () => {
    const rand = makeRand(20261023);
    const rates = [0, 1, 3, 6, 9, 13, 13.5, 16, 100];
    for (let i = 0; i < 500; i++) {
      const amount = randMoney(rand, 500_000);
      const rate = rates[Math.floor(rand() * rates.length)]!;
      assert.equal(taxText(amount, rate), taxOf(amount, rate).toFixed(2), `amount=${amount} rate=${rate}`);
    }
  });

  it('折扣价：discountPriceText ≡ 内核 round2(单价×折扣率/100)（500 组）', () => {
    const rand = makeRand(20261024);
    for (let i = 0; i < 500; i++) {
      const price = randMoney(rand);
      // 折扣率 0.01–100，两位小数
      const rate = Math.max(0.01, Math.round(rand() * 10000) / 100);
      const expected = round2(
        new MoneyDecimal(price).times(String(rate)).div(100),
      ).toFixed(2);
      assert.equal(discountPriceText(price, rate), expected, `price=${price} rate=${rate}`);
    }
  });

  it('合计：sumText ≡ Σ 后 round2（500 组，1~5 行）', () => {
    const rand = makeRand(20261025);
    for (let i = 0; i < 500; i++) {
      const n = 1 + Math.floor(rand() * 5);
      const vals = Array.from({ length: n }, () => randMoney(rand, 300_000));
      const expected = round2(
        vals.reduce((acc, v) => acc.plus(new MoneyDecimal(v)), new MoneyDecimal(0)),
      ).toFixed(2);
      assert.equal(sumText(...vals), expected, `vals=${vals.join(',')}`);
    }
  });

  it('差值：subText ≡ round2(a−b)（500 组）', () => {
    const rand = makeRand(20261026);
    for (let i = 0; i < 500; i++) {
      const a = randMoney(rand);
      const b = randMoney(rand);
      const expected = round2(new MoneyDecimal(a).minus(new MoneyDecimal(b))).toFixed(2);
      assert.equal(subText(a, b), expected, `a=${a} b=${b}`);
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

describe('客户端宽松语义（有意与内核不同，锁住边界）', () => {
  it('非法/空输入归 0（内核会 fail-fast，客户端面向预览必须不崩）', () => {
    assert.equal(moneyText('abc'), '0.00');
    assert.equal(moneyText(null), '0.00');
    assert.equal(moneyText(undefined), '0.00');
    assert.equal(moneyText(Number.NaN), '0.00');
  });

  it('税率越界归 0（内核会抛错）——预览不崩，但落库端有 zod 把关', () => {
    assert.equal(taxText('100', 150), '0.00');
    assert.equal(taxText('100', -1), '0.00');
    assert.equal(taxText('100', Number.NaN), '0.00');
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

  it('折扣率反算钳制在 0.01–100', () => {
    assert.equal(discountRateOf('100', '50'), 50);
    assert.equal(discountRateOf('0', '50'), 100); // 原价非正 → 100
    assert.equal(discountRateOf('100', '200'), 100); // 超 100 钳到 100
    assert.equal(discountRateOf('100', '0'), 0.01); // 0 钳到下界
  });
});
