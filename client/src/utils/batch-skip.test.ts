import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatBatchSkipped, summarizeBatchStatus } from './batch-skip.js';

test('formatBatchSkipped: 按 reasonCode 分组，不把第一条原因套到全部条目上', () => {
  const text = formatBatchSkipped([
    { name: 'A', reason: '已被商品引用', reasonCode: 'referenced' },
    { name: 'B', reason: '不存在或已被删除', reasonCode: 'missing' },
    { name: 'C', reason: '已被商品引用', reasonCode: 'referenced' },
  ]);
  assert.equal(text, 'A、C已被商品引用；B不存在或已被删除');
});

test('formatBatchSkipped: 每组超过 3 个时只展示前 3 个并标注总数', () => {
  const text = formatBatchSkipped([
    { name: 'A', reason: '已被商品引用', reasonCode: 'referenced' },
    { name: 'B', reason: '已被商品引用', reasonCode: 'referenced' },
    { name: 'C', reason: '已被商品引用', reasonCode: 'referenced' },
    { name: 'D', reason: '已被商品引用', reasonCode: 'referenced' },
  ]);
  assert.equal(text, 'A、B、C 等 4 个已被商品引用');
});

test('formatBatchSkipped: 原因种类超过 3 类时只展开前 3 类，其余报组数（四值词表驱动）', () => {
  const text = formatBatchSkipped([
    { name: 'A', reason: '已被 7 个商品引用', reasonCode: 'referenced' },
    { name: 'B', reason: '仍有库存（qty 5）', reasonCode: 'has_stock' },
    { name: 'C', reason: '已有 5 条出入库流水', reasonCode: 'has_records' },
    { name: 'D', reason: '不存在或已被删除', reasonCode: 'missing' },
    { name: 'E', reason: '已被 1 个商品引用', reasonCode: 'referenced' },
  ]);
  assert.equal(
    text,
    'A、E已被 7 个商品引用；B仍有库存（qty 5）；C已有 5 条出入库流水；另有 1 类原因',
  );
});

test('formatBatchSkipped: 同组不同文本归并（分组键是码不是 reason 文本）', () => {
  const text = formatBatchSkipped([
    { name: 'A', reason: '已被 7 个商品引用', reasonCode: 'referenced' },
    { name: 'B', reason: '已被 3 个商品引用', reasonCode: 'referenced' },
    { name: 'C', reason: '不存在或已被删除', reasonCode: 'missing' },
  ]);
  assert.equal(text, 'A、B已被 7 个商品引用；C不存在或已被删除');
});

test('summarizeBatchStatus: updated / missing / already 三分，不重不漏', () => {
  assert.deepEqual(
    summarizeBatchStatus({
      updated: 1,
      skipped: [{ reason: 'already' }, { reason: 'missing' }, { reason: 'already' }],
    }),
    { updated: 1, missing: 1, already: 2 },
  );
  assert.deepEqual(summarizeBatchStatus({ updated: 0, skipped: [] }), {
    updated: 0,
    missing: 0,
    already: 0,
  });
});
