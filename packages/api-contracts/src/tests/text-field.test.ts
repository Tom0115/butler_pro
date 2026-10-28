// text-field 单测（随 pnpm test:packages）：净化语义与校验边界
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  nameField,
  nameMatchKey,
  normalizeMultiline,
  nullableTextAreaField,
  nullableTextField,
  searchKeyword,
  stripInvisible,
} from '../core/text-field.js';

const brandName = nameField('品牌', 50);
const specText = nullableTextField('规格', 50);

test('nullableTextField：可空短文本卫生——剥除 + trim + 空→null + 超长拒', () => {
  assert.equal(specText.parse(' \u200B500g\u200B '), '500g');
  assert.equal(specText.parse('   '), null);
  assert.equal(specText.parse(''), null);
  assert.equal(specText.parse(null), null);
  assert.equal(specText.safeParse('x'.repeat(51)).success, false);
  const bad = specText.safeParse('x'.repeat(51));
  assert.ok(bad.success === false && bad.error.issues[0].message === '规格最长 50 个字符');
});

test('stripInvisible：比对侧（server normalizeForDup）复用的字符集契约', () => {
  assert.equal(stripInvisible('可\u200B乐\u2060\u0000'), '可乐');
  assert.equal(stripInvisible('\u202E方向覆盖\u202C'), '方向覆盖');
  assert.equal(stripInvisible('🐛与文字保留'), '🐛与文字保留');
});

test('nameMatchKey：档案按名匹配归一键——剥不可见 + 折叠空白 + trim + 小写（2026-10-28 加空白折叠）', () => {
  assert.equal(nameMatchKey(' 农\u200B心 '), nameMatchKey('农心'));
  assert.equal(nameMatchKey('Chint'), nameMatchKey('chint'));
  assert.equal(nameMatchKey(null), '');
  assert.notEqual(nameMatchKey('农心'), nameMatchKey('正泰'));
  // 空白变体归一到同一键（预检/查档与写入口 nameField 同口径）
  assert.equal(nameMatchKey('正        泰'), nameMatchKey('正 泰'));
  assert.equal(nameMatchKey('正　泰'), nameMatchKey('正 泰')); // 全角空格 U+3000
  assert.equal(nameMatchKey('Chint  Electric'), nameMatchKey('chint electric'));
  // 单个空格是词形的一部分，不能被删掉
  assert.notEqual(nameMatchKey('正 泰'), nameMatchKey('正泰'));
});

test('nameField：名称内部连续空白折叠为单个半角空格（2026-10-28）', () => {
  const brandName = nameField('品牌', 50);
  assert.equal(brandName.parse('正        泰'), '正 泰');
  assert.equal(brandName.parse('正　泰'), '正 泰'); // 全角空格 U+3000
  assert.equal(brandName.parse('正\u00A0泰'), '正 泰'); // 不换行空格 U+00A0
  assert.equal(brandName.parse('  正  泰  '), '正 泰');
  // 单个空格与英文名保持原样
  assert.equal(brandName.parse('正泰 CHINT'), '正泰 CHINT');
  assert.equal(brandName.parse('Schneider Electric'), 'Schneider Electric');
  // 控制符仍按旧口径直接删除（不转空格）
  assert.equal(brandName.parse('A\x00B\nC\tD'), 'ABCD');
});

test('searchKeyword：剥不可见 + trim，缺省 undefined，max 可选（2026-10-25 P5）', () => {
  assert.equal(searchKeyword().parse(' 农\u200B心 '), '农心');
  assert.equal(searchKeyword().parse(''), '');
  assert.equal(searchKeyword().parse(undefined), undefined);
  assert.equal(searchKeyword(5).safeParse('x'.repeat(6)).success, false);
  assert.equal(searchKeyword(5).safeParse('x'.repeat(5)).success, true);
});

// 超长文案（2026-10-26）：这个 message 会原样进用户可见输出（服务端 ZodValidationPipe
// 拼进 BizException.message；前端 defineApi 直接 toast），裸 max 会吐 zod 英文原文
test('searchKeyword：超长给中文文案，不是 zod 英文原文', () => {
  const bad = searchKeyword(100).safeParse('x'.repeat(101));
  assert.ok(bad.success === false);
  assert.equal(bad.error.issues[0].message, '关键字最长 100 个字符');
});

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

// 备注等 textarea 多行域（2026-10-28）：nullableTextField 会把 \n 一起剥掉，
// 导致用户敲的回车全丢；nullableTextAreaField 必须保留正文换行。
test('nullableTextAreaField：保留正文换行（textarea 域），CRLF/CR 统一为 LF', () => {
  const remark = nullableTextAreaField('备注', 200);
  assert.equal(remark.parse('第一行\n第二行'), '第一行\n第二行');
  assert.equal(remark.parse('第一行\r\n第二行\r第三行'), '第一行\n第二行\n第三行');
});

test('nullableTextAreaField：其余不可见字符照剥、首尾换行与空白 trim、空→null', () => {
  const remark = nullableTextAreaField('备注', 200);
  assert.equal(remark.parse('\n  内容\u200B\u0000\t仍保留  \n'), '内容仍保留');
  assert.equal(remark.parse('\n\n  \n'), null);
  assert.equal(remark.parse(''), null);
  assert.equal(remark.parse(null), null);
});

test('nullableTextAreaField：长度上限按字符计（含换行），超长给中文文案', () => {
  const remark = nullableTextAreaField('备注', 10);
  assert.equal(remark.safeParse('一二三四五\n六七八九').success, true);
  const bad = remark.safeParse('x'.repeat(11));
  assert.ok(bad.success === false && bad.error.issues[0].message === '备注最长 10 个字符');
});

test('normalizeMultiline：非字符串入参归一空串（沿用 stripInvisible 的防 500 语义）', () => {
  assert.equal(normalizeMultiline(undefined), '');
  assert.equal(normalizeMultiline(123 as unknown), '');
});
