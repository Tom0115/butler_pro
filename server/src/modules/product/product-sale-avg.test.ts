import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { computeSaleAvg, saleAvgWindow } from './product-sale-avg.js';

/**
 * 成交偏差分析纯函数单测（testing.md 分层：纯逻辑不连库）。
 * 口径锚点：数量加权（不是简单平均）、无成交 null、偏差带符号两位。
 */

describe('computeSaleAvg', () => {
  it('数量加权：10 件（1×10 + 9×9=91）均价 9.10，不是简单平均 9.50', () => {
    const r = computeSaleAvg({ totalAmount: '91.00', totalQty: '10', salePrice: '10.00' });
    assert.equal(r.avgUnitPrice, '9.10');
    assert.equal(r.deviationPct, '-9.00');
    assert.equal(r.qty, '10.00');
  });

  it('均价高于零售价：正号偏差', () => {
    const r = computeSaleAvg({ totalAmount: '108.00', totalQty: '10', salePrice: '10.00' });
    assert.equal(r.avgUnitPrice, '10.80');
    assert.equal(r.deviationPct, '+8.00');
  });

  it('期间无成交：均价 null、偏差恒 0.00（前端走无成交分支）', () => {
    const r = computeSaleAvg({ totalAmount: '0', totalQty: '0', salePrice: '10.00' });
    assert.equal(r.avgUnitPrice, null);
    assert.equal(r.deviationPct, '0.00');
    assert.equal(r.qty, '0.00');
  });

  it('持平归一为 0.00（不出 -0.00）', () => {
    const r = computeSaleAvg({ totalAmount: '100.00', totalQty: '10', salePrice: '10.00' });
    assert.equal(r.deviationPct, '0.00');
  });
});

describe('saleAvgWindow', () => {
  it('近 30 天闭区间，今天算第 1 天，两端零点归一', () => {
    const w = saleAvgWindow(new Date(2026, 8, 24, 16, 30));
    assert.equal(w.end.getFullYear(), 2026);
    assert.equal(w.end.getMonth(), 8);
    assert.equal(w.end.getDate(), 24);
    assert.equal(w.end.getHours(), 0);
    assert.equal(w.start.getMonth(), 7);
    assert.equal(w.start.getDate(), 26);
  });
});
