import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ERR } from '@butler/api-contracts';
import { Prisma } from '../../generated/prisma-client/client.js';
import { withWriteTx } from './write-tx.js';
import { casDelete, casExpect, casUpdate, casWrite } from './cas.js';

function uniqueError(target = 'name') {

  return new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
    code: 'P2002',
    clientVersion: 'test',
    meta: { target: [target] },
  });
}

function writeConflictError() {
  return new Prisma.PrismaClientKnownRequestError('Transaction failed due to a write conflict', {
    code: 'P2034',
    clientVersion: 'test',
  });
}

describe('withWriteTx', () => {
  it('把 tx 交给 work，并按内核默认 31s/2s 开事务；返回值透传', async () => {
    const calls: Array<{ maxWait?: number; timeout?: number }> = [];
    const db = {
      $transaction: async <R>(fn: (tx: unknown) => Promise<R>, opts?: { maxWait?: number; timeout?: number }) => {
        calls.push(opts ?? {});
        return fn({ id: 'tx' });
      },
    };
    const out = await withWriteTx(db as never, { context: 't' }, async (tx) => {
      assert.deepEqual(tx, { id: 'tx' });
      return 42;
    });
    assert.equal(out, 42);

    assert.deepEqual(calls[0], { maxWait: 2_000, timeout: 31_000 });
  });

  it('guardDb 的映射生效：P2002 翻成登记的 BizException', async () => {
    const db = {
      $transaction: async () => {
        throw uniqueError();
      },
    };
    await assert.rejects(
      withWriteTx(
        db as never,
        { unique: { code: ERR.DICTIONARY.BRAND_EXISTS, message: '品牌名称已存在' }, context: 't' },
        async () => 1,
      ),
      (e: { bizCode?: string }) => e.bizCode === ERR.DICTIONARY.BRAND_EXISTS,
    );
  });

  it('P2034 先重试后翻译：前两次冲突、第三次成功 → 返回业务值而非 BizException', async () => {
    let attempts = 0;
    const db = {
      $transaction: async <R>(fn: (tx: unknown) => Promise<R>) => {
        attempts += 1;
        if (attempts < 3) throw writeConflictError();
        return fn({ id: 'tx' });
      },
    };
    const out = await withWriteTx(db as never, { context: 't' }, async () => 7);
    assert.equal(out, 7);
    assert.equal(attempts, 3);
  });

  it('P2034 重试耗尽后才翻译：三次全冲突 → DATA_CONFLICT', async () => {
    const db = {
      $transaction: async () => {
        throw writeConflictError();
      },
    };
    await assert.rejects(
      withWriteTx(db as never, { context: 't' }, async () => 1),
      (e: { bizCode?: string }) => e.bizCode === ERR.SYSTEM.DATA_CONFLICT,
    );
  });

  it('P2002 不重试：唯一性冲突一次即翻译，事务只开一次', async () => {
    let attempts = 0;
    const db = {
      $transaction: async () => {
        attempts += 1;
        throw uniqueError();
      },
    };
    await assert.rejects(
      withWriteTx(
        db as never,
        { unique: { code: ERR.DICTIONARY.BRAND_EXISTS, message: '品牌名称已存在' }, context: 't' },
        async () => 1,
      ),
      (e: { bizCode?: string }) => e.bizCode === ERR.DICTIONARY.BRAND_EXISTS,
    );
    assert.equal(attempts, 1);
  });
});

const BRAND_CAS = {
  domain: 'brand',
  notFound: { code: ERR.DICTIONARY.BRAND_NOT_FOUND, message: '不存在' },
  conflict: { code: ERR.DICTIONARY.BRAND_VERSION_CONFLICT, message: '冲突' },
};

describe('casExpect', () => {
  it('版本一致 → 不抛', () => {
    assert.doesNotThrow(() => casExpect({ version: 3 }, BRAND_CAS, 3));
  });

  it('无行 → NOT_FOUND（行在手里，无需回查）', () => {
    assert.throws(
      () => casExpect(null, BRAND_CAS, 3),
      (e: { bizCode?: string }) => e.bizCode === ERR.DICTIONARY.BRAND_NOT_FOUND,
    );
  });

  it('版本不一致 → 冲突，details 带 currentVersion/expectedVersion', () => {
    assert.throws(
      () => casExpect({ version: 9 }, BRAND_CAS, 3),
      (e: { bizCode?: string; bizDetails?: unknown }) =>
        e.bizCode === ERR.DICTIONARY.BRAND_VERSION_CONFLICT &&
        JSON.stringify(e.bizDetails) === JSON.stringify({ currentVersion: 9, expectedVersion: 3 }),
    );
  });
});

describe('casWrite', () => {
  it('命中 → 返回 rows[0]，不回查', async () => {
    let reloads = 0;
    const row = await casWrite({
      domain: BRAND_CAS,
      expectedVersion: 3,
      execute: async () => [{ id: 1 }],
      reloadVersion: async () => {
        reloads += 1;
        return null;
      },
    });
    assert.deepEqual(row, { id: 1 });
    assert.equal(reloads, 0);
  });

  it('落空 + 行已没了 → NOT_FOUND', async () => {
    await assert.rejects(
      casWrite({
        domain: BRAND_CAS,
        expectedVersion: 3,
        execute: async () => [],
        reloadVersion: async () => null,
      }),
      (e: { bizCode?: string }) => e.bizCode === ERR.DICTIONARY.BRAND_NOT_FOUND,
    );
  });

  it('落空 + 行还在但版本被推走 → 冲突，details 带 currentVersion/expectedVersion', async () => {
    await assert.rejects(
      casWrite({
        domain: BRAND_CAS,
        expectedVersion: 3,
        execute: async () => [],
        reloadVersion: async () => ({ version: 9 }),
      }),
      (e: { bizCode?: string; bizDetails?: unknown }) =>
        e.bizCode === ERR.DICTIONARY.BRAND_VERSION_CONFLICT &&
        JSON.stringify(e.bizDetails) === JSON.stringify({ currentVersion: 9, expectedVersion: 3 }),
    );
  });

  it('落空 + 版本未动却没写上 → SYSTEM.DATA_CONFLICT（真相表：不变量破坏）', async () => {
    await assert.rejects(
      casWrite({
        domain: BRAND_CAS,
        expectedVersion: 3,
        execute: async () => [],
        reloadVersion: async () => ({ version: 3 }),
      }),
      (e: { bizCode?: string }) => e.bizCode === ERR.SYSTEM.DATA_CONFLICT,
    );
  });
});

describe('casDelete', () => {
  it('count>0 → 直接返回，不回查', async () => {
    let reloads = 0;
    await casDelete({
      count: 1,
      domain: BRAND_CAS,
      expectedVersion: 3,
      reloadVersion: async () => {
        reloads += 1;
        return null;
      },
    });
    assert.equal(reloads, 0);
  });

  it('count=0 + 行已没了 → NOT_FOUND', async () => {
    await assert.rejects(
      casDelete({
        count: 0,
        domain: BRAND_CAS,
        expectedVersion: 3,
        reloadVersion: async () => null,
      }),
      (e: { bizCode?: string }) => e.bizCode === ERR.DICTIONARY.BRAND_NOT_FOUND,
    );
  });

  it('count=0 + 版本被推走 → 冲突，details 带 currentVersion/expectedVersion', async () => {
    await assert.rejects(
      casDelete({
        count: 0,
        domain: BRAND_CAS,
        expectedVersion: 3,
        reloadVersion: async () => ({ version: 9 }),
      }),
      (e: { bizCode?: string; bizDetails?: unknown }) =>
        e.bizCode === ERR.DICTIONARY.BRAND_VERSION_CONFLICT &&
        JSON.stringify(e.bizDetails) === JSON.stringify({ currentVersion: 9, expectedVersion: 3 }),
    );
  });

  it('count=0 + 行还在、版本未变 → DATA_CONFLICT「删除未生效」（不变量破坏防御分支）', async () => {
    await assert.rejects(
      casDelete({
        count: 0,
        domain: BRAND_CAS,
        expectedVersion: 3,
        reloadVersion: async () => ({ version: 3 }),
      }),
      (e: { bizCode?: string; message?: string }) =>
        e.bizCode === ERR.SYSTEM.DATA_CONFLICT && /删除未生效/.test(e.message ?? ''),
    );
  });
});

describe('casUpdate', () => {
  it('写入路径：where 带 {id, version}，data 带 version 自增，outcome 返回命中行', async () => {
    const captured: Array<{ where: unknown; data: unknown }> = [];
    const outcome = await casUpdate({
      domain: BRAND_CAS,
      id: 7n,
      expectedVersion: 2,
      load: async () => ({ id: 7n, name: '旧名', version: 2 }),
      plan: (before) => ({ patch: { name: `${before.name}新` }, changedFields: ['name'] }),
      write: async (where, data) => {
        captured.push({ where, data });
        return [{ id: 7n, name: '旧名新', version: 3 }];
      },
    });
    assert.equal(outcome.changed, true);
    if (outcome.changed) assert.deepEqual(outcome.row, { id: 7n, name: '旧名新', version: 3 });
    assert.deepEqual(captured[0].where, { id: 7n, version: 2 });
    assert.deepEqual((captured[0].data as { version: unknown }).version, { increment: 1 });
  });

  it('空 patch → 不写库不涨版本，返回 before（changed:false）', async () => {
    let writes = 0;
    const before = { id: 7n, name: '旧名', version: 2 };
    const outcome = await casUpdate({
      domain: BRAND_CAS,
      id: 7n,
      expectedVersion: 2,
      load: async () => before,
      plan: () => ({ patch: {}, changedFields: [] }),
      write: async () => {
        writes += 1;
        return [];
      },
    });
    assert.equal(outcome.changed, false);
    assert.equal(outcome.before, before);
    assert.deepEqual(outcome.changedFields, []);
    assert.equal(writes, 0);
  });

  it('陈旧令牌 + 内容没变 → 先拦冲突，不进 plan、不发写（P2-1：空改动不绕过乐观锁）', async () => {
    let plans = 0;
    let writes = 0;
    await assert.rejects(
      casUpdate({
        domain: BRAND_CAS,
        id: 7n,
        expectedVersion: 2,
        load: async () => ({ id: 7n, name: '旧名', version: 9 }),
        plan: () => {
          plans += 1;
          return { patch: {}, changedFields: [] };
        },
        write: async () => {
          writes += 1;
          return [];
        },
      }),
      (e: { bizCode?: string; bizDetails?: unknown }) =>
        e.bizCode === ERR.DICTIONARY.BRAND_VERSION_CONFLICT &&
        JSON.stringify(e.bizDetails) === JSON.stringify({ currentVersion: 9, expectedVersion: 2 }),
    );
    assert.equal(plans, 0);
    assert.equal(writes, 0);
  });

  it('行不存在 → NOT_FOUND，不进 plan、不发写', async () => {
    let plans = 0;
    await assert.rejects(
      casUpdate({
        domain: BRAND_CAS,
        id: 7n,
        expectedVersion: 2,
        load: async () => null,
        plan: () => {
          plans += 1;
          return { patch: { name: 'x' }, changedFields: ['name'] };
        },
        write: async () => [],
      }),
      (e: { bizCode?: string }) => e.bizCode === ERR.DICTIONARY.BRAND_NOT_FOUND,
    );
    assert.equal(plans, 0);
  });

  it('写落空 → 回查复用 load，按真相表分类（陈旧令牌 → 冲突带当前版本）', async () => {
    let loads = 0;
    await assert.rejects(
      casUpdate({
        domain: BRAND_CAS,
        id: 7n,
        expectedVersion: 2,
        load: async () => {
          loads += 1;
          return loads > 1
            ? { id: 7n, name: '旧名', version: 6 }
            : { id: 7n, name: '旧名', version: 2 };
        },
        plan: () => ({ patch: { name: '新名' }, changedFields: ['name'] }),
        write: async () => [],
      }),
      (e: { bizCode?: string; bizDetails?: unknown }) =>
        e.bizCode === ERR.DICTIONARY.BRAND_VERSION_CONFLICT &&
        JSON.stringify(e.bizDetails) === JSON.stringify({ currentVersion: 6, expectedVersion: 2 }),
    );
    assert.equal(loads, 2);
  });
});
