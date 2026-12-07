import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  BATCH_DELETE_SKIP_REASON,
  ERR,
  LOG_ACTIONS,
  LOG_MODULES,
} from '@butler/api-contracts';
import type { TransactionRunner } from '../db/write-tx.js';
import type { OperationLogWriter } from '../logger/operation-log.js';
import { BizException } from '../exceptions/biz.exception.js';
import { runBatchDelete, type BatchDeleteSpec } from './batch-delete.js';

interface LoggedEntry {
  targetDesc: string;
  detail: Record<string, unknown>;
}

interface Harness {
  logs: LoggedEntry[];
  spec: BatchDeleteSpec;
}

function harness(tx: object, overrides: Partial<BatchDeleteSpec> = {}): Harness {
  const logs: LoggedEntry[] = [];
  const prisma = {
    $transaction: (fn: (client: object) => Promise<unknown>) => fn(tx),
  } as unknown as TransactionRunner;
  const opLog = {
    log: async (entry: LoggedEntry) => {
      logs.push(entry);
    },
  } as unknown as OperationLogWriter;
  const operator = { id: 1n, username: 'tester' };
  return {
    logs,
    spec: {
      prisma,
      opLog,
      operator,
      ids: ['1', '2'],
      context: 'brandBatchDelete',
      label: '品牌',
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.BRAND_BATCH_DELETE,
      table: 'brands',
      inUseCode: ERR.PRODUCT.IN_USE,
      inUseRaceMessage: '删除瞬间有商品挂上了引用，本次未删除任何品牌，请刷新后重试',
      listNames: async () => [
        { id: 1n, name: 'A' },
        { id: 2n, name: 'B' },
      ],
      inUseReasons: async () => new Map<string, string>(),
      deleteRows: async (_tx, ids) => ids.length,
      ...overrides,
    },
  };
}

test('按 id 升序 FOR UPDATE 加锁，复核在锁后，只删无引用行', async () => {
  const seq: string[] = [];
  const sqlRef = { text: '' };
  const deleted: bigint[] = [];
  const h = harness(
    {
      $queryRaw: async (strings: TemplateStringsArray) => {
        seq.push('lock');
        sqlRef.text = strings.join(' ');
        return [
          { id: 1n, name: 'A' },
          { id: 2n, name: 'B' },
        ];
      },
    },
    {
      inUseReasons: async (aliveIds, tx) => {
        if (!tx) return new Map<string, string>();
        seq.push('refcheck');
        assert.deepEqual(aliveIds, [1n, 2n]);
        return new Map([['2', '已被商品引用']]);
      },
      deleteRows: async (_tx, ids) => {
        seq.push('delete');
        deleted.push(...ids);
        return ids.length;
      },
    },
  );

  const out = await runBatchDelete(h.spec);

  assert.match(sqlRef.text, /ORDER BY id FOR UPDATE/);
  assert.deepEqual(seq, ['lock', 'refcheck', 'delete']);
  assert.deepEqual(deleted, [1n]);
  assert.deepEqual(out, {
    deleted: 1,
    skipped: [
      {
        id: '2',
        name: 'B',
        reason: '已被商品引用',
        reasonCode: BATCH_DELETE_SKIP_REASON.REFERENCED,
      },
    ],
  });
  assert.deepEqual(h.logs[0]?.detail, {
    attempted: 2,
    deleted: 1,
    candidates: [{ id: '1', name: 'A' }],
    skipped: out.skipped,
  });
});

test('加锁只拿到部分候选：锁不到的行补 skipped，名字回填预读真名', async () => {
  const h = harness({
    $queryRaw: async () => [{ id: 1n, name: 'A' }],
  });

  const out = await runBatchDelete(h.spec);

  assert.deepEqual(out, {
    deleted: 1,
    skipped: [
      {
        id: '2',
        name: 'B',
        reason: '不存在或已被删除',
        reasonCode: BATCH_DELETE_SKIP_REASON.MISSING,
      },
    ],
  });
});

test('锁内无可删行：deleteRows 收空集，候选与跳过仍对账', async () => {
  const deletedArgs: bigint[][] = [];
  const h = harness(
    {
      $queryRaw: async () => [],
    },
    {
      deleteRows: async (_tx, ids) => {
        deletedArgs.push(ids);
        return ids.length;
      },
    },
  );

  const out = await runBatchDelete(h.spec);

  assert.deepEqual(deletedArgs, [[]]);
  assert.deepEqual(out, {
    deleted: 0,
    skipped: [
      {
        id: '1',
        name: 'A',
        reason: '不存在或已被删除',
        reasonCode: BATCH_DELETE_SKIP_REASON.MISSING,
      },
      {
        id: '2',
        name: 'B',
        reason: '不存在或已被删除',
        reasonCode: BATCH_DELETE_SKIP_REASON.MISSING,
      },
    ],
  });
  assert.deepEqual(h.logs[0]?.detail, {
    attempted: 2,
    deleted: 0,
    candidates: [],
    skipped: out.skipped,
  });
});

test('预检已剔除全部候选：锁段不执行，直接记 0 删日志', async () => {
  const h = harness(
    {
      $queryRaw: async () => {
        throw new Error('预检后无候选时不应执行锁段');
      },
    },
    {
      listNames: async () => [{ id: 1n, name: 'A' }],
      inUseReasons: async () => new Map([['1', '已被商品引用']]),
    },
  );

  const out = await runBatchDelete(h.spec);

  assert.deepEqual(out, {
    deleted: 0,
    skipped: [
      { id: '1', name: 'A', reason: '已被商品引用', reasonCode: BATCH_DELETE_SKIP_REASON.REFERENCED },
      {
        id: '2',
        name: '#2',
        reason: '不存在或已被删除',
        reasonCode: BATCH_DELETE_SKIP_REASON.MISSING,
      },
    ],
  });
  assert.deepEqual(h.logs[0]?.detail, {
    attempted: 2,
    deleted: 0,
    candidates: [],
    skipped: out.skipped,
  });
});

test('skipped 全体按 id 升序：事务内消失行 id 小于事务外预检拒行 id 时不得分段前置', async () => {
  const h = harness(
    {
      $queryRaw: async () => [],
    },
    {
      ids: ['1', '5'],
      listNames: async () => [
        { id: 1n, name: 'A' },
        { id: 5n, name: 'E' },
      ],
      inUseReasons: async () => new Map([['5', '已被商品引用']]),
    },
  );

  const out = await runBatchDelete(h.spec);

  assert.deepEqual(out.skipped, [
    {
      id: '1',
      name: 'A',
      reason: '不存在或已被删除',
      reasonCode: BATCH_DELETE_SKIP_REASON.MISSING,
    },
    { id: '5', name: 'E', reason: '已被商品引用', reasonCode: BATCH_DELETE_SKIP_REASON.REFERENCED },
  ]);
});

test('入参重复 id 在入口去重升序：attempted 按集合计数，不产生幻影 skip', async () => {
  const deletedIds: bigint[][] = [];
  const h = harness(
    {
      $queryRaw: async () => [
        { id: 1n, name: 'A' },
        { id: 2n, name: 'B' },
      ],
    },
    {
      ids: ['2', '1', '2'],
      deleteRows: async (_tx, ids) => {
        deletedIds.push(ids);
        return ids.length;
      },
    },
  );

  const out = await runBatchDelete(h.spec);

  assert.deepEqual(deletedIds, [[1n, 2n]]);
  assert.deepEqual(out, { deleted: 2, skipped: [] });
  assert.deepEqual(h.logs[0]?.detail, {
    attempted: 2,
    deleted: 2,
    candidates: [
      { id: '1', name: 'A' },
      { id: '2', name: 'B' },
    ],
    skipped: [],
  });
});

test('入参含非法 id：入口转换即整批拒绝，不触发预检与锁段', async () => {
  const h = harness(
    {
      $queryRaw: async () => {
        throw new Error('非法 id 不应到达锁段');
      },
    },
    {
      ids: ['1', 'abc'],
      listNames: async () => {
        throw new Error('非法 id 不应到达预检');
      },
    },
  );

  await assert.rejects(
    runBatchDelete(h.spec),
    (e: unknown) => e instanceof BizException && e.bizCode === ERR.VALIDATION.FAILED,
  );
});
