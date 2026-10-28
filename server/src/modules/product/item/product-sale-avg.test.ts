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

  // 回归（2026-10-21 审计）：零售价为 0 时曾直接崩溃——
  // `sale.gt(0) ? ... : dec(0)` 把 **number** 0 传给 dec，而 dec 全域禁 number，
  // 于是抛「非法金额入参」。走不到"偏差无定义"的兜底分支，整个接口 500。
  it('零售价为 0：偏差按 0 处理，不崩（dec 禁 number 的回归）', () => {
    const r = computeSaleAvg({ totalAmount: '100.00', totalQty: '10', salePrice: '0.00' });
    assert.equal(r.deviationPct, '0.00');
    assert.equal(r.avgUnitPrice, '10.00');
  });

  // 回归（2026-10-21 审计）：偏差是**百分数**不是金额，曾误用 round2（内含 guard2
  // 按 decimal(12,2) 金额值域封顶）。均价接近上限时偏差可达 1e10 量级，
  // 被误拦成 MONEY_OUT_OF_RANGE，接口报「金额超出允许范围」——语义完全错位。
  it('偏差超金额值域时不误抛（百分数不走 guard2 的回归）', () => {
    const r = computeSaleAvg({
      totalAmount: '9999999999.99',
      totalQty: '1',
      salePrice: '1.00',
    });
    assert.equal(r.avgUnitPrice, '9999999999.99');
    // (9999999999.99 − 1) / 1 × 100 = 999999999899.00，远超 decimal(12,2) 上限
    assert.equal(r.deviationPct, '+999999999899.00');
  });

  it('均价走 moneyText 出口（值域护栏 + -0 归一在位）', () => {
    // 均价超 decimal(12,2) 上限时仍应抛错（护栏不能被 toFixed 绕过）
    assert.throws(
      () => computeSaleAvg({ totalAmount: '9999999999.99', totalQty: '0.01', salePrice: '1.00' }),
      /超出允许范围/,
    );
  });
});

describe('saleAvgWindow', () => {
  it('近 30 天闭区间，今天算第 1 天；两端 = 东八区今日的 UTC 零点瞬间', () => {
    // 东八区 2026-09-24 16:30（UTC 08:30）；期望以 UTC 绝对时刻书写，进程时区免疫
    const w = saleAvgWindow(new Date('2026-09-24T08:30:00Z'));
    assert.equal(w.end.toISOString(), '2026-09-24T00:00:00.000Z');
    assert.equal(w.start.toISOString(), '2026-08-26T00:00:00.000Z');
  });

  it('跨日界：UTC 已次日但东八区仍属当日，按东八区归日', () => {
    const w = saleAvgWindow(new Date('2026-09-30T17:00:00Z')); // 东八区 10-01 01:00
    assert.equal(w.end.toISOString(), '2026-10-01T00:00:00.000Z');
    assert.equal(w.start.toISOString(), '2026-09-02T00:00:00.000Z');
  });
});
