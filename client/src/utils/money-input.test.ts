import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeMoneyBlurValue, sanitizeMoneyInput } from './money-input';

test('sanitizeMoneyInput 全角转半角并剥离杂字符', () => {
  assert.equal(sanitizeMoneyInput('１２３．４５'), '123.45');
  assert.equal(sanitizeMoneyInput('1,234.5.6'), '1234.56');
  assert.equal(sanitizeMoneyInput('a1b2'), '12');
  assert.equal(sanitizeMoneyInput(' 1 2 '), '12');
});

test('sanitizeMoneyInput 负号只保留首位', () => {
  assert.equal(sanitizeMoneyInput('-1-2'), '-12');
  assert.equal(sanitizeMoneyInput('1-2'), '12');
  assert.equal(sanitizeMoneyInput('－12'), '-12');
});

test('sanitizeMoneyInput 保持打字中间态合法', () => {
  assert.equal(sanitizeMoneyInput('-'), '-');
  assert.equal(sanitizeMoneyInput('.'), '.');
  assert.equal(sanitizeMoneyInput('1e3'), '13');
  assert.equal(sanitizeMoneyInput('1.'), '1.');
  assert.equal(sanitizeMoneyInput('-.5'), '-.5');
});

test('normalizeMoneyBlurValue half-up 归一', () => {
  assert.equal(normalizeMoneyBlurValue('12.345', { precision: 2 }), '12.35');
  assert.equal(normalizeMoneyBlurValue('12.344', { precision: 2 }), '12.34');
  assert.equal(normalizeMoneyBlurValue('-0.001', { precision: 2 }), '0.00');
});

test('normalizeMoneyBlurValue minimalDecimal 最简出口', () => {
  assert.equal(normalizeMoneyBlurValue('2.50', { precision: 2, minimalDecimal: true }), '2.5');
  assert.equal(normalizeMoneyBlurValue('20.00', { precision: 2, minimalDecimal: true }), '20');
  assert.equal(normalizeMoneyBlurValue('2.555', { precision: 2, minimalDecimal: true }), '2.56');
});

test('normalizeMoneyBlurValue min/max 钳制', () => {
  assert.equal(normalizeMoneyBlurValue('0.001', { precision: 2, min: '1' }), '1.00');
  assert.equal(normalizeMoneyBlurValue('99', { precision: 2, max: '100' }), '99.00');
  assert.equal(normalizeMoneyBlurValue('999', { precision: 2, max: '100' }), '100.00');
});

test('normalizeMoneyBlurValue 与原文相同返回 null', () => {
  assert.equal(normalizeMoneyBlurValue('12.30', { precision: 2 }), null);
  assert.equal(normalizeMoneyBlurValue('2.5', { precision: 2, minimalDecimal: true }), null);
});

test('normalizeMoneyBlurValue 未完成输入归空串', () => {
  assert.equal(normalizeMoneyBlurValue('-', { precision: 2 }), '');
  assert.equal(normalizeMoneyBlurValue('.', { precision: 2 }), '');
  assert.equal(normalizeMoneyBlurValue('-.', { precision: 2 }), '');
});
