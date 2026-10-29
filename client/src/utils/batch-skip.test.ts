import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatBatchSkipped } from './batch-skip.js';

test('formatBatchSkipped: 按原因分组，不把第一条原因套到全部条目上', () => {
  const text = formatBatchSkipped([
    { name: 'A', reason: '已被商品引用' },
    { name: 'B', reason: '不存在或已被删除' },
    { name: 'C', reason: '已被商品引用' },
  ]);
  assert.equal(text, 'A、C已被商品引用；B不存在或已被删除');
});

test('formatBatchSkipped: 每组超过 3 个时只展示前 3 个并标注总数', () => {
  const text = formatBatchSkipped([
    { name: 'A', reason: '已被商品引用' },
    { name: 'B', reason: '已被商品引用' },
    { name: 'C', reason: '已被商品引用' },
    { name: 'D', reason: '已被商品引用' },
  ]);
  assert.equal(text, 'A、B、C 等 4 个已被商品引用');
});

test('formatBatchSkipped: 原因种类超过 3 类时只展开前 3 类，其余报组数', () => {
  // 单位的 reason 带引用数（「已被 7 个商品引用」「已被 3 个商品引用」…），大批量删时
  // 不同计数各成一类，不封顶会拼出几十段
  const text = formatBatchSkipped([
    { name: 'A', reason: '已被 7 个商品引用' },
    { name: 'B', reason: '已被 3 个商品引用' },
    { name: 'C', reason: '已被 2 个商品引用' },
    { name: 'D', reason: '已被 1 个商品引用' },
    { name: 'E', reason: '不存在或已被删除' },
  ]);
  assert.equal(
    text,
    'A已被 7 个商品引用；B已被 3 个商品引用；C已被 2 个商品引用；另有 2 类原因',
  );
});
