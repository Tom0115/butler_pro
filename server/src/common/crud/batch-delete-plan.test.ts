import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BATCH_DELETE_SKIP_REASON, ERR, LOG_ACTIONS, LOG_MODULES } from '@butler/api-contracts';
import { BizException } from '../exceptions/biz.exception.js';
import {
  BATCH_DELETE_MISSING_REASON,
  batchDeleteLogEntry,
  classifyBatchDeleteRows,
  mergeBatchDeleteSkips,
  rowsFromNames,
  rowsVanishedAfterLock,
  toDbIds,
} from './batch-delete-plan.js';

test('toDbIds 入口收口：字符串去重、转 bigint 升序', () => {
  assert.deepEqual(toDbIds(['10', '2', '5', '2']), [2n, 5n, 10n]);
});

test('toDbIds 非法 id 抛 BizException', () => {
  assert.throws(
    () => toDbIds(['1', 'abc']),
    (e: unknown) => e instanceof BizException && e.bizCode === ERR.VALIDATION.FAILED,
  );
});

test('rowsFromNames 预读名单缺行补 name=null', () => {
  assert.deepEqual(rowsFromNames([1n, 2n], [{ id: 2n, name: 'B' }]), [
    { id: 1n, name: null },
    { id: 2n, name: 'B' },
  ]);
});

test('真相表：name 缺 → MISSING 占位名，引用命中不改变判定序', () => {
  const out = classifyBatchDeleteRows([{ id: 1n, name: null }], new Map([['1', '已被商品引用']]));
  assert.deepEqual(out, {
    deletable: [],
    skipped: [
      {
        id: '1',
        name: '#1',
        reason: BATCH_DELETE_MISSING_REASON,
        reasonCode: BATCH_DELETE_SKIP_REASON.MISSING,
      },
    ],
  });
});

test('真相表：引用命中 → IN_USE；无引用 → deletable', () => {
  const out = classifyBatchDeleteRows(
    [
      { id: 1n, name: 'A' },
      { id: 2n, name: 'B' },
    ],
    new Map([['2', '已被商品引用']]),
  );
  assert.deepEqual(out, {
    deletable: [{ id: 1n, name: 'A' }],
    skipped: [
      { id: '2', name: 'B', reason: '已被商品引用', reasonCode: BATCH_DELETE_SKIP_REASON.IN_USE },
    ],
  });
});

test('rowsVanishedAfterLock：锁读缺行回填预读真名', () => {
  const out = rowsVanishedAfterLock(
    [
      { id: 1n, name: 'A' },
      { id: 2n, name: 'B' },
    ],
    [{ id: 1n, name: 'A' }],
  );
  assert.deepEqual(out, [
    {
      id: '2',
      name: 'B',
      reason: BATCH_DELETE_MISSING_REASON,
      reasonCode: BATCH_DELETE_SKIP_REASON.MISSING,
    },
  ]);
});

test('mergeBatchDeleteSkips：跨段合并按 bigint 数值升序，字符串字典序 10<5 不出现', () => {
  const out = mergeBatchDeleteSkips([
    [
      {
        id: '10',
        name: 'J',
        reason: BATCH_DELETE_MISSING_REASON,
        reasonCode: BATCH_DELETE_SKIP_REASON.MISSING,
      },
    ],
    [{ id: '5', name: 'E', reason: '已被商品引用', reasonCode: BATCH_DELETE_SKIP_REASON.IN_USE }],
  ]);
  assert.deepEqual(out.map((s) => s.id), ['5', '10']);
});

test('batchDeleteLogEntry：审计四键 + candidates wire 投影 + targetDesc', () => {
  const entry = batchDeleteLogEntry({
    operator: { id: 7n, username: 'tester' },
    module: LOG_MODULES.PRODUCT,
    action: LOG_ACTIONS.BRAND_BATCH_DELETE,
    label: '品牌',
    attempted: 3,
    deleted: 1,
    candidates: [{ id: 1n, name: 'A' }],
    skipped: [
      {
        id: '2',
        name: '#2',
        reason: BATCH_DELETE_MISSING_REASON,
        reasonCode: BATCH_DELETE_SKIP_REASON.MISSING,
      },
    ],
  });
  assert.equal(entry.userId, 7n);
  assert.equal(entry.username, 'tester');
  assert.equal(entry.module, LOG_MODULES.PRODUCT);
  assert.equal(entry.action, LOG_ACTIONS.BRAND_BATCH_DELETE);
  assert.equal(entry.targetDesc, '品牌批量删除（1 个，跳过 1 个）');
  assert.deepEqual(entry.detail, {
    attempted: 3,
    deleted: 1,
    candidates: [{ id: '1', name: 'A' }],
    skipped: [
      {
        id: '2',
        name: '#2',
        reason: BATCH_DELETE_MISSING_REASON,
        reasonCode: BATCH_DELETE_SKIP_REASON.MISSING,
      },
    ],
  });
});
