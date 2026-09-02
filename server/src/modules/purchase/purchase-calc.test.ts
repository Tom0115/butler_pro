import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { allocateFreight, calcLineAmount, weightedAvgCost } from './purchase-calc.js';

/**
 * 采购成本计算单测（A3/A6，9.10"改必须带测试"核心）：
 * 移动加权均价、运费分摊守恒、行金额取整。
 */
describe('weightedAvgCost 移动加权均价（A3）', () => {
  it('结存为 0：新均价 = 实收单价（无运费）', () => {
    assert.equal(weightedAvgCost({ bookQty: 0, bookAvgCost: null, inboundQty: 100, inboundAmount: 380, freightShare: 0 }), 3.8);
  });

  it('有结存：加权混合', () => {
    // (100 × 3.8 + 50 × 4.4) / 150 = 600/150 = 4
    assert.equal(
      weightedAvgCost({ bookQty: 100, bookAvgCost: 3.8, inboundQty: 50, inboundAmount: 220, freightShare: 0 }),
      4,
    );
  });

  it('有结存 + 运费摊入（A6）', () => {
    // (100 × 4 + 220 + 30) / 150 = 650/150 = 4.3333…
    assert.equal(
      weightedAvgCost({ bookQty: 100, bookAvgCost: 4, inboundQty: 50, inboundAmount: 220, freightShare: 30 }),
      4.3333,
    );
  });

  it('小数数量（0.5kg 场景）', () => {
    // (0 × 0 + 0.5 × 26) / 0.5 = 26
    assert.equal(weightedAvgCost({ bookQty: 0, bookAvgCost: null, inboundQty: 0.5, inboundAmount: 13, freightShare: 0 }), 26);
  });

  it('入库数量为 0 抛错', () => {
    assert.throws(() => weightedAvgCost({ bookQty: 5, bookAvgCost: 1, inboundQty: 0, inboundAmount: 0, freightShare: 0 }));
  });
});

describe('allocateFreight 运费按金额比例摊入（A6）', () => {
  it('守恒：Σ分摊 ≡ 运费，大额吃尾差', () => {
    const shares = allocateFreight(100, [380, 220]);
    assert.deepEqual(shares, [63.33, 36.67]); // 100×38/60=63.33、100×22/60=36.67
    const sum = shares.reduce((a, b) => a + b, 0);
    assert.equal(Math.round(sum * 100), 10000);
  });

  it('运费为 0 全 0', () => {
    assert.deepEqual(allocateFreight(0, [100, 50]), [0, 0]);
  });
});

describe('calcLineAmount 行金额（唯一取整点）', () => {
  it('精确乘法', () => {
    assert.equal(calcLineAmount(3, 12.34), 37.02);
  });

  it('小数数量 half-up：0.5 × 5.55 = 2.775 → 2.78', () => {
    assert.equal(calcLineAmount(0.5, 5.55), 2.78);
  });
});
