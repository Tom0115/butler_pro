// name-field 单测（随 pnpm test:packages）：净化语义与校验边界
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nameField } from './name-field.js';

const brandName = nameField('品牌', 50);

test('净化：零宽字符被剥（视觉相同 → 字节相同的重档防线）', () => {
  const r = brandName.parse('施\u200B耐德');
  assert.equal(r, '施耐德');
});

test('净化：控制字符（换行/制表/NUL）被剥，emoji 与各国文字保留', () => {
  assert.equal(brandName.parse('A\x00B\nC\tD'), 'ABCD');
  assert.equal(brandName.parse('🐛牌'), '🐛牌');
  assert.equal(brandName.parse('正泰 CHINT'), '正泰 CHINT');
});

test('净化后 trim：剥完露出的首尾空白一并去掉', () => {
  assert.equal(brandName.parse('\u200B  德力西  \uFEFF'), '德力西');
});

test('剥后为空被 min 拦（全零宽输入 = 空名）', () => {
  assert.equal(brandName.safeParse('\u200B\u200B').success, false);
});

test('长度边界：50 个汉字过、51 拒；文案含 label', () => {
  assert.equal(brandName.safeParse('牌'.repeat(50)).success, true);
  assert.equal(brandName.safeParse('牌'.repeat(51)).success, false);
  const bad = brandName.safeParse('');
  assert.equal(bad.success, false);
  assert.ok(bad.success === false && bad.error.issues[0].message.includes('品牌'));
});
