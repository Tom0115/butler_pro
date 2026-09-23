import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MoneyError } from './money-error.js';
import { adjustPrice, isValidPriceText } from './price-adjust.js';

// 批量改价纯计算：前后端同源的口径锁死——舍入边界、方向语义、值域护栏。
// 预览与落库共用本函数，任何口径变更都以此为验收基准。

describe('adjustPrice', () => {
  it('set：统一设价，sign 无语义，现价不参与计算', () => {
    assert.equal(adjustPrice('10.00', { mode: 'set', sign: '-', value: '9.99' }), '9.99');
    assert.equal(adjustPrice('0.01', { mode: 'set', sign: '+', value: '128.00' }), '128.00');
  });

  it('offset：加减金额', () => {
    assert.equal(adjustPrice('10.00', { mode: 'offset', sign: '+', value: '0.50' }), '10.50');
    assert.equal(adjustPrice('10.00', { mode: 'offset', sign: '-', value: '3.00' }), '7.00');
  });

  it('percent：按比例，half-up 两位收口（26.775 → 26.78）', () => {
    assert.equal(adjustPrice('25.50', { mode: 'percent', sign: '+', value: '5' }), '26.78');
    assert.equal(adjustPrice('10.00', { mode: 'percent', sign: '-', value: '10' }), '9.00');
    assert.equal(adjustPrice('100.00', { mode: 'percent', sign: '+', value: '0.05' }), '100.05');
  });

  it('下调可产生 0.00 / 负数文本——合法性交由 isValidPriceText 判定', () => {
    assert.equal(adjustPrice('0.01', { mode: 'percent', sign: '-', value: '99.9' }), '0.00');
    assert.equal(adjustPrice('10.00', { mode: 'offset', sign: '-', value: '13.00' }), '-3.00');
  });

  it('取整：先按模式计算再抹零，half-up（3.15 抹角 → 3.20）', () => {
    const rule = { mode: 'percent', sign: '+', value: '5' } as const;
    assert.equal(adjustPrice('3.00', { ...rule, rounding: 'none' }), '3.15');
    assert.equal(adjustPrice('3.00', { ...rule, rounding: 'jiao' }), '3.20');
    assert.equal(adjustPrice('3.00', { ...rule, rounding: 'yuan' }), '3.00');
    assert.equal(adjustPrice('3.14', { mode: 'set', sign: '+', value: '3.15', rounding: 'jiao' }), '3.20');
    assert.equal(adjustPrice('99.60', { mode: 'offset', sign: '+', value: '0.20', rounding: 'yuan' }), '100.00');
  });

  it('结果超列宽上限抛 MoneyError（调用方收集违规项整批拒绝）', () => {
    assert.throws(
      () => adjustPrice('9999999999.99', { mode: 'offset', sign: '+', value: '0.01' }),
      MoneyError,
    );
  });
});

describe('isValidPriceText', () => {
  it('大于 0 且不超上限为合法', () => {
    assert.ok(isValidPriceText('0.01'));
    assert.ok(isValidPriceText('9.99'));
    assert.ok(isValidPriceText('9999999999.99'));
  });

  it('零 / 负数 / 超上限 / 非法文本为不合法', () => {
    assert.ok(!isValidPriceText('0.00'));
    assert.ok(!isValidPriceText('-3.00'));
    assert.ok(!isValidPriceText('10000000000.00'));
    assert.ok(!isValidPriceText('abc'));
  });
});
