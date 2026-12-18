import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cmpMoney, discountPriceText, lineAmountText, moneyText, sumText, taxText, tryMoneyText } from './money';
import { groupDigits, money } from './format';

test('moneyText half-up 到 canonical 两位', () => {
  assert.equal(moneyText('12.345'), '12.35');
  assert.equal(moneyText('12.344'), '12.34');
  assert.equal(moneyText(12.3), '12.30');
  assert.equal(moneyText(null), '0.00');
  assert.equal(moneyText(''), '0.00');
});

test('tryMoneyText 非法输入归 null', () => {
  assert.equal(tryMoneyText('abc'), null);
  assert.equal(tryMoneyText('12.30'), '12.30');
});

test('cmpMoney 精确比较', () => {
  assert.equal(cmpMoney('9.99', '10'), -1);
  assert.equal(cmpMoney('10', '10.00'), 0);
  assert.equal(cmpMoney('0.001', '0'), 1);
});

test('sumText 连加后一次性 half-up', () => {
  assert.equal(sumText('0.1', '0.2'), '0.30');
  assert.equal(sumText('1.005', '2.005', '3.005'), '6.02');
});

test('lineAmountText 行金额 round2', () => {
  assert.equal(lineAmountText('3.335', 1), '3.34');
  assert.equal(lineAmountText('12.50', '3'), '37.50');
});

test('discountPriceText / taxText 非法率归 0 不抛', () => {
  assert.equal(discountPriceText('10', '50'), '5.00');
  assert.equal(discountPriceText('10', '200'), '0.00');
  assert.equal(taxText('100', '13'), '13.00');
  assert.equal(taxText('100', 'abc'), '0.00');
});

test('groupDigits 千分位', () => {
  assert.equal(groupDigits('1234567.89'), '1,234,567.89');
  assert.equal(groupDigits('999'), '999');
  assert.equal(groupDigits(''), '');
});

test('money 展示格式', () => {
  assert.equal(money('1234567.8'), '¥1,234,567.80');
  assert.equal(money(''), '—');
  assert.equal(money(null), '—');
});
