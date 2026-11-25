import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  BATCH_DELETE_SKIP_REASON,
  ERR,
  LOG_ACTIONS,
  LOG_MODULES,
} from '@butler/api-contracts';
import type { PrismaService } from '../../prisma/prisma.service.js';
import type { OperationLogService } from '../../system/operation-log.service.js';
import type { AuthUser } from '../../auth/auth.decorators.js';
import { runArchiveBatchDelete, type ArchiveBatchDeleteSpec } from './archive-write.js';

interface LoggedEntry {
  targetDesc: string;
  detail: Record<string, unknown>;
}

interface Harness {
  logs: LoggedEntry[];
  spec: ArchiveBatchDeleteSpec;
}

function harness(tx: object, overrides: Partial<ArchiveBatchDeleteSpec> = {}): Harness {
  const logs: LoggedEntry[] = [];
  const prisma = {
    $transaction: (fn: (client: object) => Promise<unknown>) => fn(tx),
  } as unknown as PrismaService;
  const opLog = {
    log: async (entry: LoggedEntry) => {
      logs.push(entry);
    },
  } as unknown as OperationLogService;
  const operator = { id: 1n, username: 'tester' } as AuthUser;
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
      recheckInUseReasons: async () => new Map<string, string>(),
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
      recheckInUseReasons: async (_tx, aliveIds) => {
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

  const out = await runArchiveBatchDelete(h.spec);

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
        reasonCode: BATCH_DELETE_SKIP_REASON.IN_USE,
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

  const out = await runArchiveBatchDelete(h.spec);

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

test('锁内无可删行：不调用 deleteRows，候选与跳过仍对账', async () => {
  let deleteCalled = false;
  const h = harness(
    {
      $queryRaw: async () => [],
    },
    {
      deleteRows: async () => {
        deleteCalled = true;
        return 0;
      },
    },
  );

  const out = await runArchiveBatchDelete(h.spec);

  assert.equal(deleteCalled, false);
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

test('预检已剔除全部候选：不开锁事务，直接记 0 删日志', async () => {
  const h = harness(
    {
      $queryRaw: async () => {
        throw new Error('预检后无候选时不应进入加锁事务');
      },
    },
    {
      listNames: async () => [{ id: 1n, name: 'A' }],
      inUseReasons: async () => new Map([['1', '已被商品引用']]),
    },
  );

  const out = await runArchiveBatchDelete(h.spec);

  assert.deepEqual(out, {
    deleted: 0,
    skipped: [
      { id: '1', name: 'A', reason: '已被商品引用', reasonCode: BATCH_DELETE_SKIP_REASON.IN_USE },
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
