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
