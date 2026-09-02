import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Decimal } from 'decimal.js';
import { add, allocate, dec, div, mul, round2, round4, sub } from './money.js';

/**
 * 金额计算单测（AGENTS 9.10 钱相关设计）：
 * 钱的算术收口模块，重点验证舍入口径（half-up）与分摊守恒（Σ ≡ 总额）。
 */
describe('money 基础运算', () => {
  it('十进制精确：0.1 + 0.2 = 0.3（JS number 是 0.30000000000000004）', () => {
    assert.equal(add(0.1, 0.2).toFixed(2), '0.30');
  });

  it('mul × round2：行金额 half-up 舍入', () => {
    assert.equal(round2(mul('3', '33.335')).toFixed(2), '100.01'); // 100.005 → 100.01
    assert.equal(round2(mul('2.5', '4.229')).toFixed(2), '10.57'); // 10.5725 → 10.57
  });

  it('round2 边界：1.005/2.675 half-up 进位', () => {
    assert.equal(round2('1.005').toFixed(2), '1.01');
    assert.equal(round2('2.675').toFixed(2), '2.68');
    assert.equal(round2('1.004').toFixed(2), '1.00');
  });

  it('round4：成本/均价 4 位', () => {
    assert.equal(round4(div(100, 3)).toFixed(4), '33.3333');
  });

  it('sub/add 混合 string/number/Decimal', () => {
    assert.equal(sub('10', 0.1).toFixed(2), '9.90');
    assert.equal(add(dec('1.1'), new Decimal(2), 3).toFixed(2), '6.10');
  });

  it('div 除 0 抛错', () => {
    assert.throws(() => div(10, 0), /除数为 0/);
  });
});

describe('allocate 最大余数法分摊', () => {
  it('100 元分 3 等份 = 33.34/33.33/33.33', () => {
    const parts = allocate(100, [1, 1, 1]);
    assert.deepEqual(parts.map((p) => p.toFixed(2)), ['33.34', '33.33', '33.33']);
  });

  it('10 元分 3 等份 = 3.34/3.33/3.33', () => {
    const parts = allocate(10, [1, 1, 1]);
    assert.deepEqual(parts.map((p) => p.toFixed(2)), ['3.34', '3.33', '3.33']);
  });

  it('按权重分摊且守恒（运费摊销场景）', () => {
    const parts = allocate('12.35', [100, 235.5, 0.25]);
    const sum = parts.reduce<Decimal>((acc, p) => acc.plus(p), new Decimal(0));
    assert.equal(sum.toFixed(2), '12.35');
  });

  it('权重为 0 的份额得 0', () => {
    const parts = allocate('90', [2, 0, 1]);
    assert.deepEqual(parts.map((p) => p.toFixed(2)), ['60.00', '0.00', '30.00']);
  });

  it('总额为 0 全部为 0', () => {
    const parts = allocate(0, [1, 2, 3]);
    assert.deepEqual(parts.map((p) => p.toFixed(2)), ['0.00', '0.00', '0.00']);
  });

  it('随机守恒：100 组随机分摊 Σ ≡ 总额（分不变）', () => {
    let seed = 20260902;
    const rand = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    for (let i = 0; i < 100; i++) {
      const total = Math.round(rand() * 100000) / 100; // 最多两位小数
      const n = 1 + Math.floor(rand() * 8);
      const weights = Array.from({ length: n }, () => rand());
      const parts = allocate(total, weights);
      const sumCents = parts.reduce((acc, p) => acc + Number(p.times(100)), 0);
      assert.equal(sumCents, Math.round(total * 100), `total=${total} weights=${weights}`);
    }
  });

  it('负总额 / 空权重 / 全 0 权重抛错', () => {
    assert.throws(() => allocate(-1, [1]), /不能为负/);
    assert.throws(() => allocate(10, []), /不能为空/);
    assert.throws(() => allocate(10, [0, 0]), /须为正/);
  });
});
