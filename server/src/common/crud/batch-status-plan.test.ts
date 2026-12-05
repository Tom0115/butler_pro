import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BATCH_SKIP_REASON, LOG_ACTIONS, LOG_MODULES } from '@butler/api-contracts';
import {
  batchStatusLogEntry,
  classifyBatchStatusRows,
  unchangedIds,
} from './batch-status-plan.js';

test('unchangedIds：attempted 减去 changed 的差集，保持入参次序', () => {
  assert.deepEqual(unchangedIds([1n, 2n, 3n], [2n]), [1n, 3n]);
  assert.deepEqual(unchangedIds([1n, 2n], [1n, 2n]), []);
  assert.deepEqual(unchangedIds([1n], []), [1n]);
});

test('真相表：changed 命中计 updated；未命中在册 already；未命中不在册 missing', () => {
  const out = classifyBatchStatusRows([1n, 2n, 3n], [1n], [3n]);
  assert.deepEqual(out, {
    changed: ['1'],
    skipped: [
      { id: '2', reason: BATCH_SKIP_REASON.MISSING },
      { id: '3', reason: BATCH_SKIP_REASON.ALREADY },
    ],
  });
});

test('真相表：全命中 skipped 空；全落空 changed 空且全 missing', () => {
  assert.deepEqual(classifyBatchStatusRows([1n], [1n], []), { changed: ['1'], skipped: [] });
  assert.deepEqual(classifyBatchStatusRows([1n], [], []), {
    changed: [],
    skipped: [{ id: '1', reason: BATCH_SKIP_REASON.MISSING }],
  });
});

test('真相表：skipped 按入参（bigint 升序）次序输出，wire 字典序 10<5 不出现', () => {
  const out = classifyBatchStatusRows([5n, 10n], [], []);
  assert.deepEqual(out.skipped.map((s) => s.id), ['5', '10']);
});

test('恒等式：changed.length + skipped.length === attempted.length', () => {
  const out = classifyBatchStatusRows([1n, 2n, 3n, 4n], [2n, 4n], [1n]);
  assert.equal(out.changed.length + out.skipped.length, 4);
});

test('batchStatusLogEntry：审计四键 + changed wire 投影 + targetDesc', () => {
  const entry = batchStatusLogEntry({
    operator: { id: 7n, username: 'tester' },
    module: LOG_MODULES.PRODUCT,
    action: LOG_ACTIONS.BRAND_BATCH_STATUS,
    label: '品牌',
    statusLabel: '停用',
    status: 'DISABLED',
    changed: ['1', '2'],
    skipped: [{ id: '3', reason: BATCH_SKIP_REASON.MISSING }],
  });
  assert.equal(entry.userId, 7n);
  assert.equal(entry.username, 'tester');
  assert.equal(entry.module, LOG_MODULES.PRODUCT);
  assert.equal(entry.action, LOG_ACTIONS.BRAND_BATCH_STATUS);
  assert.equal(entry.targetDesc, '品牌批量停用（2 个，跳过 1 个）');
  assert.deepEqual(entry.detail, {
    count: 2,
    status: 'DISABLED',
    ids: ['1', '2'],
    skipped: [{ id: '3', reason: BATCH_SKIP_REASON.MISSING }],
  });
});
