import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { allocateFreight, calcLineAmount, weightedAvgCost } from './purchase-calc.js';
import { add } from '../../common/utils/money.js';

/**
 * 采购成本计算单测（A3/A6，money.md"改必须带测试"核心）：
 * 移动加权均价、运费分摊守恒、行金额取整。
 * strict string 模式（money.md）：入参一律 DecInput（canonical 文本/Decimal，number 禁入），
 * 出口 weightedAvgCost = 四位小数文本、calcLineAmount = 两位小数文本、allocateFreight = Decimal[]。
 */
describe('weightedAvgCost 移动加权均价（A3）', () => {
  it('结存为 0：新均价 = 实收单价（无运费）', () => {
    assert.equal(
      weightedAvgCost({ bookQty: '0', bookAvgCost: null, inboundQty: '100', inboundAmount: '380', freightShare: '0' }),
      '3.8000',
    );
  });

  it('有结存：加权混合', () => {
    // (100 × 3.8 + 50 × 4.4) / 150 = 600/150 = 4
    assert.equal(
      weightedAvgCost({ bookQty: '100', bookAvgCost: '3.8', inboundQty: '50', inboundAmount: '220', freightShare: '0' }),
      '4.0000',
    );
  });

  it('有结存 + 运费摊入（A6）', () => {
    // (100 × 4 + 220 + 30) / 150 = 650/150 = 4.3333…
    assert.equal(
      weightedAvgCost({ bookQty: '100', bookAvgCost: '4', inboundQty: '50', inboundAmount: '220', freightShare: '30' }),
      '4.3333',
    );
  });

  it('小数数量（0.5kg 场景）', () => {
    // (0 × 0 + 0.5 × 26) / 0.5 = 26
    assert.equal(
      weightedAvgCost({ bookQty: '0', bookAvgCost: null, inboundQty: '0.5', inboundAmount: '13', freightShare: '0' }),
      '26.0000',
    );
  });

  it('canonical 文本入参（契约 string 模式直喂）', () => {
    assert.equal(
      weightedAvgCost({ bookQty: '100.00', bookAvgCost: '4.0000', inboundQty: '50.00', inboundAmount: '220.00', freightShare: '30.00' }),
      '4.3333',
    );
  });

  it('入库数量为 0 抛错', () => {
    assert.throws(() =>
      weightedAvgCost({ bookQty: '5', bookAvgCost: '1', inboundQty: '0', inboundAmount: '0', freightShare: '0' }),
    );
  });
});

describe('allocateFreight 运费按金额比例摊入（A6）', () => {
  it('守恒：Σ分摊 ≡ 运费，大额吃尾差（文本行金额权重）', () => {
    const shares = allocateFreight('100.00', ['380.00', '220.00']);
    assert.deepEqual(shares.map((s) => s.toFixed(2)), ['63.33', '36.67']); // 100×38/60=63.33、100×22/60=36.67
    const sum = add(...shares);
    assert.equal(sum.toFixed(2), '100.00');
  });

  it('运费为 0 全 0', () => {
    assert.deepEqual(allocateFreight('0', ['100', '50']).map((s) => s.toFixed(2)), ['0.00', '0.00']);
  });
});

describe('calcLineAmount 行金额（唯一取整点）', () => {
  it('精确乘法', () => {
    assert.equal(calcLineAmount('3', '12.34'), '37.02');
  });

  it('小数数量 half-up：0.5 × 5.55 = 2.775 → 2.78', () => {
    assert.equal(calcLineAmount('0.5', '5.55'), '2.78');
  });

  it('canonical 文本入参（契约 string 模式）', () => {
    assert.equal(calcLineAmount('0.50', '5.55'), '2.78');
  });
});
