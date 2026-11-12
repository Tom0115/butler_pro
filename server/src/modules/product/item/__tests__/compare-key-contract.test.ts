// 归一判重键单一来源（2026-11-12 收敛）：档案 name_norm（品牌/单位/客户/分类）与商品 dup_key 共用同一 normalizeForDup，
// 删全部空白 → "正 泰"与"正泰"视为同一。旧 toCompareKey（保留内部空格）已弃用，运行时零调用，勿再按旧口径改回。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeForDup } from '../../../../common/utils/name-dup.js';

test('归一判重键：内部空白一律删除——正 泰 与 正泰 视为同一', () => {
  assert.equal(normalizeForDup('正 泰'), '正泰');
  assert.equal(normalizeForDup('正泰'), '正泰');
  assert.equal(normalizeForDup('正 泰'), normalizeForDup('正泰'));
});

test('归一判重键：全角/全角空格/零宽/大小写都折平（ＴＣＬ、正　泰、含零宽空格）', () => {
  assert.equal(normalizeForDup('ＴＣＬ'), normalizeForDup('tcl'));
  assert.equal(normalizeForDup('正　泰'), normalizeForDup('正泰'));
  assert.equal(normalizeForDup('可' + String.fromCharCode(0x200b) + '乐'), normalizeForDup('可乐'));
});

test('归一判重键幂等', () => {
  assert.equal(normalizeForDup(normalizeForDup('正 泰')), normalizeForDup('正 泰'));
});
