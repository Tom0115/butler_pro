import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { groupDigits, money } from './format';

describe('money 展示格式化', () => {
  it('canonical 文本与 number 入参：两位小数 + 千分位', () => {
    assert.equal(money('0.00'), '¥0.00');
    assert.equal(money('12.3'), '¥12.30');
    assert.equal(money('1234567.891'), '¥1,234,567.89');
    assert.equal(money('9999999999.99'), '¥9,999,999,999.99');
    assert.equal(money(-1234.5), '¥-1,234.50');
    assert.equal(money(100), '¥100.00');
    assert.equal(money(0.1 + 0.2), '¥0.30');
  });

  it('half-up 舍入，与金额内核同口径', () => {
    assert.equal(money('1.005'), '¥1.01');
    assert.equal(money('1.015'), '¥1.02');
    assert.equal(money('1.025'), '¥1.03');
    assert.equal(money('2.3449'), '¥2.34');
    assert.equal(money('2.345'), '¥2.35');
    assert.equal(money(1.005), '¥1.01');
  });

  it('空值与非数显示 —，绝不抛异常', () => {
    assert.equal(money(null), '—');
    assert.equal(money(undefined), '—');
    assert.equal(money(''), '—');
    assert.equal(money('abc'), '—');
    assert.equal(money(Number.NaN), '—');
    assert.equal(money(Number.POSITIVE_INFINITY), '—');
    assert.equal(money(Number.NEGATIVE_INFINITY), '—');
    assert.equal(money('-0'), '¥0.00');
    assert.equal(money(-0), '¥0.00');
  });

  it('非 canonical 文法不当作金额展示', () => {
    assert.equal(money('1e3'), '—');
    assert.equal(money('1e+21'), '—');
    assert.equal(money('0x1f'), '—');
    assert.equal(money(' 12.30 '), '—');
    assert.equal(money('.5'), '—');
    assert.equal(money('5.'), '—');
    assert.equal(money('+12.30'), '—');
    assert.equal(money('1,234.56'), '—');
  });

  it('number 走十进制语义的 toString，不走二进制展开', () => {
    assert.equal(money(0.1), '¥0.10');
    assert.equal(money(1e21), '¥1,000,000,000,000,000,000,000.00');
    assert.equal(money(5e-324), '¥0.00');
    assert.equal(money(Number.MAX_SAFE_INTEGER), '¥9,007,199,254,740,991.00');
    assert.equal(money(123456789.125), '¥123,456,789.13');
  });

  it('groupDigits：仅整数部分分组，非数字文本原样', () => {
    assert.equal(groupDigits(''), '');
    assert.equal(groupDigits('1234567'), '1,234,567');
    assert.equal(groupDigits('1234.5'), '1,234.5');
    assert.equal(groupDigits('abc'), 'abc');
    assert.equal(groupDigits('999'), '999');
    assert.equal(groupDigits('1000000'), '1,000,000');
  });
});
