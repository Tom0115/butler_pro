import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { computeSaleAvg, saleAvgWindow } from '../shared/product-sale-avg.js';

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

  it('零售价为 0：偏差按 0 处理，不崩（dec 禁 number 的回归）', () => {
    const r = computeSaleAvg({ totalAmount: '100.00', totalQty: '10', salePrice: '0.00' });
    assert.equal(r.deviationPct, '0.00');
    assert.equal(r.avgUnitPrice, '10.00');
  });

  it('偏差超金额值域时不误抛（百分数不走 guard2 的回归）', () => {
    const r = computeSaleAvg({
      totalAmount: '9999999999.99',
      totalQty: '1',
      salePrice: '1.00',
    });
    assert.equal(r.avgUnitPrice, '9999999999.99');

    assert.equal(r.deviationPct, '+999999999899.00');
  });

  it('均价走 moneyText 出口（值域护栏 + -0 归一在位）', () => {

    assert.throws(
      () => computeSaleAvg({ totalAmount: '9999999999.99', totalQty: '0.01', salePrice: '1.00' }),
      /超出允许范围/,
    );
  });

  it('净量为负（退货超过销售）：均价 null、qty 归 0.00', () => {
    const r = computeSaleAvg({ totalAmount: '-30.00', totalQty: '-3', salePrice: '10.00' });
    assert.equal(r.avgUnitPrice, null);
    assert.equal(r.qty, '0.00');
    assert.equal(r.deviationPct, '0.00');
  });

  it('净额为 0（全退）：均价 null，qty 保留净量', () => {
    const r = computeSaleAvg({ totalAmount: '0.00', totalQty: '10', salePrice: '10.00' });
    assert.equal(r.avgUnitPrice, null);
    assert.equal(r.qty, '10.00');
    assert.equal(r.deviationPct, '0.00');
  });
});

describe('saleAvgWindow', () => {
  it('近 30 天闭区间，今天算第 1 天；两端 = 东八区今日的 UTC 零点瞬间', () => {

    const w = saleAvgWindow(new Date('2026-09-24T08:30:00Z'));
    assert.equal(w.end.toISOString(), '2026-09-24T00:00:00.000Z');
    assert.equal(w.start.toISOString(), '2026-08-26T00:00:00.000Z');
  });

  it('跨日界：UTC 已次日但东八区仍属当日，按东八区归日', () => {
    const w = saleAvgWindow(new Date('2026-09-30T17:00:00Z'));
    assert.equal(w.end.toISOString(), '2026-10-01T00:00:00.000Z');
    assert.equal(w.start.toISOString(), '2026-09-02T00:00:00.000Z');
  });
});
