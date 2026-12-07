import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatBatchSkipped, summarizeBatchStatus } from './batch-skip.js';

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

test('formatBatchSkipped: 有 reasonCode 时按 code 分组，文案取首条 reason', () => {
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
