import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ERR, LOG_ACTIONS, LOG_MODULES } from '@butler/api-contracts';
import type { Prisma } from '../../generated/prisma-client/client.js';
import type { TransactionRunner } from '../db/transaction.js';
import type { OperationLogWriter } from '../logger/operation-log.js';
import { BizException } from '../exceptions/biz.exception.js';
import { runRowDelete, rowDeleteLogEntry, type RowDeleteSpec } from './row-delete.js';

interface LoggedEntry {
  targetDesc?: string;
  targetId?: bigint;
  detail?: unknown;
}

interface Harness {
  logs: LoggedEntry[];
  spec: RowDeleteSpec;
}

type DeleteRowSpec = RowDeleteSpec['deleteRow'];
type LoadBeforeSpec = RowDeleteSpec['loadBefore'];

function harness(tx: object, overrides: Partial<RowDeleteSpec> = {}): Harness {
  const logs: LoggedEntry[] = [];
  const prisma = {
    $transaction: (fn: (client: object) => Promise<unknown>) => fn(tx),
  } as unknown as TransactionRunner & Prisma.TransactionClient;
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
      cas: {
        domain: 'brand',
        notFound: { code: ERR.DICTIONARY.BRAND_NOT_FOUND, message: '品牌不存在或已被删除' },
        conflict: {
          code: ERR.DICTIONARY.BRAND_VERSION_CONFLICT,
          message: '该品牌已被他人修改，请刷新后重试',
        },
      },
      id: '1',
      version: 7,
      context: 'brandDelete',
      label: '品牌',
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.BRAND_DELETE,
      snapshot: (before: { name: string; version: number }) => ({
        name: before.name,
        status: 'enabled',
      }),
      inUseCode: ERR.PRODUCT.IN_USE,
      inUseRaceMessage: '删除瞬间有商品挂上了该品牌，本次未删除，请刷新后重试',
      inUseMessage: () => '该品牌已被商品引用，无法删除',
      loadBefore: async () => ({ name: '正泰', version: 7 }),
      inUseReason: async () => null,
      deleteRow: async () => 1,
      ...overrides,
    },
  };
}

function bizOf(e: unknown): BizException {
  return e as BizException;
}

test('主线顺序：锁内读行 → CAS 断言 → 引用预检 → 删除 → 审计', async () => {
  const seq: string[] = [];
  const h = harness(
    {},
    {
      loadBefore: async () => {
        seq.push('load');
        return { name: '正泰', version: 7 };
      },
      inUseReason: async () => {
        seq.push('refcheck');
        return null;
      },
      deleteRow: async () => {
        seq.push('delete');
        return 1;
      },
    },
  );

  const out = await runRowDelete(h.spec);

  assert.deepEqual(seq, ['load', 'refcheck', 'delete']);
  assert.deepEqual(out, { success: true });
  assert.equal(h.logs.length, 1);
  assert.equal(h.logs[0]?.targetDesc, '品牌 正泰');
  assert.deepEqual(h.logs[0]?.detail, { snapshot: { name: '正泰', status: 'enabled' } });
});

test('目标本就不存在 → NOT_FOUND，不触引用预检与删除，不留审计', async () => {
  const h = harness(
    {},
    {
      loadBefore: async () => null,
      inUseReason: async () => {
        throw new Error('CAS 不通过时不应查引用');
      },
      deleteRow: async () => {
        throw new Error('CAS 不通过时不应删除');
      },
    },
  );

  await assert.rejects(runRowDelete(h.spec), (e: unknown) => {
    return bizOf(e).bizCode === ERR.DICTIONARY.BRAND_NOT_FOUND;
  });
  assert.deepEqual(h.logs, []);
});

test('版本漂移 → VERSION_CONFLICT 带 currentVersion/expectedVersion，不触引用预检', async () => {
  const h = harness(
    {},
    {
      loadBefore: async () => ({ name: '正泰', version: 8 }),
      inUseReason: async () => {
        throw new Error('版本漂移时不应查引用');
      },
      deleteRow: async () => {
        throw new Error('版本漂移时不应删除');
      },
    },
  );

  await assert.rejects(runRowDelete(h.spec), (e: unknown) => {
    return (
      bizOf(e).bizCode === ERR.DICTIONARY.BRAND_VERSION_CONFLICT &&
      (bizOf(e).bizDetails as { currentVersion: number }).currentVersion === 8 &&
      (bizOf(e).bizDetails as { expectedVersion: number }).expectedVersion === 7
    );
  });
  assert.deepEqual(h.logs, []);
});

test('版本过期且被引用并存 → 先说 VERSION_CONFLICT（version 优先于被引用）', async () => {
  const seq: string[] = [];
  const h = harness(
    {},
    {
      loadBefore: async () => ({ name: '正泰', version: 8 }),
      inUseReason: async () => {
        seq.push('refcheck');
        return '已被商品引用';
      },
      deleteRow: async () => {
        throw new Error('版本过期时不应删除');
      },
    },
  );

  await assert.rejects(runRowDelete(h.spec), (e: unknown) => {
    return bizOf(e).bizCode === ERR.DICTIONARY.BRAND_VERSION_CONFLICT;
  });
  assert.deepEqual(seq, []);
  assert.deepEqual(h.logs, []);
});

test('被引用 → IN_USE，不触发删除、不留审计', async () => {
  const h = harness(
    {},
    {
      inUseReason: async () => '已被商品引用',
      deleteRow: async () => {
        throw new Error('被引用时不应删除');
      },
    },
  );

  await assert.rejects(runRowDelete(h.spec), (e: unknown) => {
    return (
      bizOf(e).bizCode === ERR.PRODUCT.IN_USE &&
      bizOf(e).bizMessage === '该品牌已被商品引用，无法删除'
    );
  });
  assert.deepEqual(h.logs, []);
});

test('删除 0 行且回查行已没了 → NOT_FOUND（并发已删，非幂等）', async () => {
  let loads = 0;
  const wheres: Array<{ id: bigint; version: number }> = [];
  const h = harness(
    {},
    {
      loadBefore: async () => {
        loads += 1;
        return loads === 1 ? { name: '正泰', version: 7 } : null;
      },
      deleteRow: (async (_tx: object, where: { id: bigint; version: number }) => {
        wheres.push(where);
        return 0;
      }) as DeleteRowSpec,
    },
  );

  await assert.rejects(runRowDelete(h.spec), (e: unknown) => {
    return bizOf(e).bizCode === ERR.DICTIONARY.BRAND_NOT_FOUND;
  });
  assert.deepEqual(wheres, [{ id: 1n, version: 7 }]);
  assert.deepEqual(h.logs, []);
});

test('删除 0 行且回查版本被推走 → VERSION_CONFLICT', async () => {
  let loads = 0;
  const h = harness(
    {},
    {
      loadBefore: async () => {
        loads += 1;
        return { name: '正泰', version: loads === 1 ? 7 : 9 };
      },
      deleteRow: async () => 0,
    },
  );

  await assert.rejects(runRowDelete(h.spec), (e: unknown) => {
    return (
      bizOf(e).bizCode === ERR.DICTIONARY.BRAND_VERSION_CONFLICT &&
      (bizOf(e).bizDetails as { currentVersion: number }).currentVersion === 9
    );
  });
  assert.deepEqual(h.logs, []);
});

test('删除 0 行且回查行在版本未动 → DATA_CONFLICT「删除未生效」（不变量破坏防御分支）', async () => {
  const h = harness(
    {},
    {
      deleteRow: async () => 0,
    },
  );

  await assert.rejects(runRowDelete(h.spec), (e: unknown) => {
    return (
      bizOf(e).bizCode === ERR.SYSTEM.DATA_CONFLICT &&
      bizOf(e).bizMessage === '删除未生效，请稍后重试'
    );
  });
  assert.deepEqual(h.logs, []);
});

test('CAS where 由内核组装：恒带 id+version，version=0 也进条件', async () => {
  const wheres: Array<{ id: bigint; version: number }> = [];
  const h = harness(
    {},
    {
      version: 0,
      loadBefore: async () => ({ name: '正泰', version: 0 }),
      deleteRow: (async (_tx: object, where: { id: bigint; version: number }) => {
        wheres.push(where);
        return 1;
      }) as DeleteRowSpec,
    },
  );

  await runRowDelete(h.spec);

  assert.deepEqual(wheres, [{ id: 1n, version: 0 }]);
});

test('落空回查经 loadBefore 派生：锁内读行走 tx，回查走外连接 spec.prisma', async () => {
  const clients: unknown[] = [];
  const tx = { tag: 'tx' };
  let loads = 0;
  const h = harness(tx, {
    loadBefore: (async (client: unknown) => {
      clients.push(client);
      loads += 1;
      return loads === 1 ? { name: '正泰', version: 7 } : null;
    }) as LoadBeforeSpec,
    deleteRow: async () => 0,
  });

  await assert.rejects(runRowDelete(h.spec), (e: unknown) => {
    return bizOf(e).bizCode === ERR.DICTIONARY.BRAND_NOT_FOUND;
  });

  assert.equal(clients.length, 2);
  assert.equal(clients[0], tx);
  assert.equal(clients[1], h.spec.prisma);
});

test('非法 id 入口即拒：不进事务、不触预检与锁段', async () => {
  let txEntered = false;
  const prisma = {
    $transaction: () => {
      txEntered = true;
      throw new Error('非法 id 不应进事务');
    },
  } as unknown as TransactionRunner & Prisma.TransactionClient;
  const h = harness({}, { id: 'abc', prisma });

  await assert.rejects(runRowDelete(h.spec), (e: unknown) => {
    return bizOf(e).bizCode === ERR.VALIDATION.FAILED;
  });
  assert.equal(txEntered, false);
});

test('rowDeleteLogEntry：targetDesc/明细快照/targetId 单源组装', () => {
  const entry = rowDeleteLogEntry({
    operator: { id: 2n, username: '乐天' },
    module: LOG_MODULES.PRODUCT,
    action: LOG_ACTIONS.BRAND_DELETE,
    label: '品牌',
    id: 3n,
    before: { name: '正泰', version: 7 },
    snapshot: { name: '正泰', status: 'enabled', remark: null },
  });

  assert.deepEqual(entry, {
    userId: 2n,
    username: '乐天',
    module: LOG_MODULES.PRODUCT,
    action: LOG_ACTIONS.BRAND_DELETE,
    targetId: 3n,
    targetDesc: '品牌 正泰',
    detail: { snapshot: { name: '正泰', status: 'enabled', remark: null } },
  });
});
