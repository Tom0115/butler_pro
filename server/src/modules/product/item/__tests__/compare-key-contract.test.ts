// 比较键两档差异契约锁（2026-11-09）：档案名 toCompareKey 与商品 dup 的 normalizeForDup 刻意不同，别合并。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toCompareKey } from '@butler/api-contracts';
import { normalizeForDup } from '../product-shared.js';

test('两档比较键：内部空格处理不同——档案名保留、商品 dup 删除（刻意不同）', () => {
  assert.equal(toCompareKey('正 泰'), '正 泰');
  assert.equal(normalizeForDup('正 泰'), '正泰');
  assert.notEqual(toCompareKey('正 泰'), normalizeForDup('正 泰'));
});

test('两档比较键：宽度折叠 + 大小写 + 剥不可见上一致（全角标点/全角字母/零宽都算同一）', () => {
  assert.equal(toCompareKey('可乐（大瓶）'), normalizeForDup('可乐（大瓶）'));
  assert.equal(toCompareKey('ＴＣＬ'), normalizeForDup('ＴＣＬ'));
  assert.equal(toCompareKey('可\u200B乐'), normalizeForDup('可\u200B乐'));
});

test('两档比较键各自幂等', () => {
  assert.equal(normalizeForDup(normalizeForDup('正 泰')), normalizeForDup('正 泰'));
  assert.equal(toCompareKey(toCompareKey('正 泰')), toCompareKey('正 泰'));
});
