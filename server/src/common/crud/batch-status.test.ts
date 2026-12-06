import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BATCH_SKIP_REASON, ERR, LOG_ACTIONS, LOG_MODULES } from '@butler/api-contracts';
import type { TransactionRunner } from '../db/write-tx.js';
import type { OperationLogWriter } from '../logger/operation-log.js';
import { BizException } from '../exceptions/biz.exception.js';
import {
  runBatchStatus,
  type BatchStatusBaseSpec,
  type BatchStatusDefaultLogSpec,
  type BatchStatusLogOverrideSpec,
  type BatchStatusSpec,
} from './batch-status.js';

interface LoggedEntry {
  targetDesc?: string;
  detail?: Record<string, unknown>;
  txSeen?: unknown;
}

interface Harness {
  logs: LoggedEntry[];
  spec: BatchStatusSpec;
}

type SpecOverrides = Partial<BatchStatusBaseSpec> &
  Partial<BatchStatusDefaultLogSpec> &
  Partial<BatchStatusLogOverrideSpec>;

function harness(tx: object, overrides: SpecOverrides = {}): Harness {
  const logs: LoggedEntry[] = [];
  const prisma = {
    $transaction: (fn: (client: object) => Promise<unknown>) => fn(tx),
  } as unknown as TransactionRunner;
  const opLog = {
    log: async (entry: LoggedEntry, opts?: { tx?: unknown }) => {
      logs.push({ ...entry, txSeen: opts?.tx });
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
      status: 'DISABLED',
      statusLabel: '停用',
      context: 'brandBatchStatus',
      label: '品牌',
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.BRAND_BATCH_STATUS,
      markChanged: async (_tx, ids) => ids.map((id) => ({ id })),
      findExisting: async (_tx, ids) => ids.map((id) => ({ id })),
      ...overrides,
    },
  };
}

function bizOf(e: unknown): BizException {
  return e as BizException;
}

test('主线顺序：markChanged → findExisting(rest) → 审计同事务，返回 updated/skipped', async () => {
  const seq: string[] = [];
  const txToken = { name: 'tx' };
  const h = harness(txToken, {
    markChanged: async (_tx, ids) => {
      seq.push('mark');
      assert.deepEqual(ids, [1n, 2n]);
      return [{ id: 1n }];
    },
    findExisting: async (_tx, ids) => {
      seq.push('existing');
      assert.deepEqual(ids, [2n]);
      return [{ id: 2n }];
    },
  });

  const out = await runBatchStatus(h.spec);

  assert.deepEqual(seq, ['mark', 'existing']);
  assert.deepEqual(out, {
    updated: 1,
    skipped: [{ id: '2', reason: BATCH_SKIP_REASON.ALREADY }],
  });
  assert.equal(h.logs.length, 1);
  assert.equal(h.logs[0]?.targetDesc, '品牌批量停用（1 个，跳过 1 个）');
  assert.deepEqual(h.logs[0]?.detail, {
    count: 1,
    status: 'DISABLED',
    ids: ['1'],
    skipped: [{ id: '2', reason: BATCH_SKIP_REASON.ALREADY }],
  });
  assert.equal(h.logs[0]?.txSeen, txToken);
});

test('全命中：rest 为空不触 findExisting，审计仍写', async () => {
  const h = harness(
    {},
    {
      findExisting: async () => {
        throw new Error('rest 为空时不应回查');
      },
    },
  );

  const out = await runBatchStatus(h.spec);

  assert.deepEqual(out, { updated: 2, skipped: [] });
  assert.equal(h.logs.length, 1);
  assert.deepEqual(h.logs[0]?.detail, {
    count: 2,
    status: 'DISABLED',
    ids: ['1', '2'],
    skipped: [],
  });
});

test('updated:0：全落空仍写审计 ids:[]，在册 already、缺行 missing', async () => {
  const h = harness(
    {},
    {
      markChanged: async () => [],
      findExisting: async (_tx, ids) => [ids[0]!].map((id) => ({ id })),
    },
  );

  const out = await runBatchStatus(h.spec);

  assert.deepEqual(out, {
    updated: 0,
    skipped: [
      { id: '1', reason: BATCH_SKIP_REASON.ALREADY },
      { id: '2', reason: BATCH_SKIP_REASON.MISSING },
    ],
  });
  assert.equal(h.logs.length, 1);
  assert.equal(h.logs[0]?.targetDesc, '品牌批量停用（0 个，跳过 2 个）');
  assert.deepEqual(h.logs[0]?.detail, {
    count: 0,
    status: 'DISABLED',
    ids: [],
    skipped: out.skipped,
  });
});

test('重复 id 去重：写动词只收一次，attempted 按集合语义计数', async () => {
  const received: bigint[][] = [];
  const h = harness(
    {},
    {
      ids: ['2', '1', '2'],
      markChanged: async (_tx, ids) => {
        received.push(ids);
        return ids.map((id) => ({ id }));
      },
    },
  );

  const out = await runBatchStatus(h.spec);

  assert.deepEqual(received, [[1n, 2n]]);
  assert.deepEqual(out, { updated: 2, skipped: [] });
});

test('非法 id 入口即拒：不进事务、不触写动词、不留审计', async () => {
  const prisma = {
    $transaction: async () => {
      throw new Error('非法 id 不应进事务');
    },
  };
  const logs: LoggedEntry[] = [];
  const h = harness(prisma, {
    ids: ['1', 'abc'],
    markChanged: async () => {
      throw new Error('非法 id 不应触写动词');
    },
    opLog: {
      log: async (entry: LoggedEntry) => {
        logs.push(entry);
      },
    } as unknown as OperationLogWriter,
  });

  await assert.rejects(runBatchStatus(h.spec), (e: unknown) => {
    return bizOf(e).bizCode === ERR.VALIDATION.FAILED;
  });
  assert.deepEqual(logs, []);
});

test('skipped 按 bigint 数值升序：入参乱序 9/4 输出 4/9', async () => {
  const h = harness(
    {},
    {
      ids: ['9', '4'],
      markChanged: async () => [],
      findExisting: async () => [],
    },
  );

  const out = await runBatchStatus(h.spec);

  assert.deepEqual(out.skipped.map((s) => s.id), ['4', '9']);
});

test('beforeWrite 先于写动词、事务内执行', async () => {
  const seq: string[] = [];
  const h = harness({}, {
    beforeWrite: async () => {
      seq.push('before');
    },
    markChanged: async (_tx, ids) => {
      seq.push('mark');
      return ids.map((id) => ({ id }));
    },
    findExisting: async () => [],
  });

  const out = await runBatchStatus(h.spec);

  assert.deepEqual(seq, ['before', 'mark']);
  assert.deepEqual(out, { updated: 2, skipped: [] });
});

test('beforeWrite 抛错短路：不触写动词、不留审计、BizException 原样透出', async () => {
  const seq: string[] = [];
  const logs: LoggedEntry[] = [];
  const h = harness({}, {
    beforeWrite: async () => {
      seq.push('before');
      throw new BizException(ERR.DICTIONARY.CATEGORY_NOT_FOUND, '目标分类不存在');
    },
    markChanged: async () => {
      seq.push('mark');
      return [];
    },
    opLog: {
      log: async (entry: LoggedEntry) => {
        logs.push(entry);
      },
    } as unknown as OperationLogWriter,
  });

  await assert.rejects(runBatchStatus(h.spec), (e: unknown) => {
    return bizOf(e).bizCode === ERR.DICTIONARY.CATEGORY_NOT_FOUND;
  });
  assert.deepEqual(seq, ['before']);
  assert.deepEqual(logs, []);
});

test('logEntry 覆盖：审计形状由调用方单源，outcome 传 changed/skipped', async () => {
  const h = harness(
    {},
    {
      markChanged: async (_tx, ids) => [ids[0]!].map((id) => ({ id })),
      findExisting: async (_tx, ids) => [ids[0]!].map((id) => ({ id })),
      logEntry: ({ changed, skipped }) => ({
        userId: 1n,
        username: 'tester',
        module: LOG_MODULES.PRODUCT,
        action: LOG_ACTIONS.PRODUCT_BATCH_STATUS,
        targetDesc: `域内审计（${changed.length} 个，跳过 ${skipped.length} 个）`,
        detail: { count: changed.length, ids: changed, skipped },
      }),
    },
  );

  const out = await runBatchStatus(h.spec);

  assert.equal(out.updated, 1);
  assert.equal(h.logs.length, 1);
  assert.equal(h.logs[0]?.targetDesc, '域内审计（1 个，跳过 1 个）');
  assert.deepEqual(h.logs[0]?.detail, {
    count: 1,
    ids: ['1'],
    skipped: [{ id: '2', reason: BATCH_SKIP_REASON.ALREADY }],
  });
});
