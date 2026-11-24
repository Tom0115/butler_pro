import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ERR } from '@butler/api-contracts';
import { Prisma } from '../../generated/prisma-client/client.js';
import { withWriteTx } from './write-tx.js';
import { assertCasVersion, changedKeys, requireCasRow, throwVersionConflict } from './cas.js';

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
        { unique: { code: ERR.PRODUCT.BRAND_EXISTS, message: '品牌名称已存在' }, context: 't' },
        async () => 1,
      ),
      (e: { bizCode?: string }) => e.bizCode === ERR.PRODUCT.BRAND_EXISTS,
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
        { unique: { code: ERR.PRODUCT.BRAND_EXISTS, message: '品牌名称已存在' }, context: 't' },
        async () => 1,
      ),
      (e: { bizCode?: string }) => e.bizCode === ERR.PRODUCT.BRAND_EXISTS,
    );
    assert.equal(attempts, 1);
  });
});

const BRAND_CAS = {
  domain: 'brand',
  notFound: { code: ERR.PRODUCT.BRAND_NOT_FOUND, message: '不存在' },
  conflict: { code: ERR.PRODUCT.BRAND_VERSION_CONFLICT, message: '冲突' },
};

describe('changedKeys', () => {
  const fields = ['name', 'contact', 'status'] as const;

  it('undefined = 不改：不入集', () => {
    const changed = changedKeys(fields, { contact: '李四' }, { name: '甲', contact: '张三' });
    assert.deepEqual([...changed], ['contact']);
  });

  it('null 对有值 = 清空：入集', () => {
    const changed = changedKeys(fields, { contact: null }, { name: '甲', contact: '张三' });
    assert.deepEqual([...changed], ['contact']);
  });

  it('值相同不入集（null 对 null 同样不算改动）', () => {
    const changed = changedKeys(fields, { name: '甲', contact: null }, { name: '甲', contact: null });
    assert.deepEqual([...changed], []);
  });

  it('顺序跟随字段清单，可用 has 判定', () => {
    const changed = changedKeys(fields, { status: 'disabled', name: '乙' }, { name: '甲', status: 'enabled' });
    assert.deepEqual([...changed], ['name', 'status']);
    assert.ok(changed.has('status') && !changed.has('contact'));
  });
});

describe('requireCasRow', () => {
  it('有行直接返回', async () => {
    const row = await requireCasRow({ id: 1 }, async () => null, BRAND_CAS, 3);
    assert.deepEqual(row, { id: 1 });
  });

  it('空行 + 行已没了 → NOT_FOUND', async () => {
    await assert.rejects(
      requireCasRow(null, async () => null, BRAND_CAS, 3),
      (e: { bizCode?: string }) => e.bizCode === ERR.PRODUCT.BRAND_NOT_FOUND,
    );
  });

  it('空行 + 行还在 → 版本冲突，details 带 currentVersion/expectedVersion', async () => {
    await assert.rejects(
      requireCasRow(null, async () => ({ version: 9 }), BRAND_CAS, 3),
      (e: { bizCode?: string; bizDetails?: unknown }) =>
        e.bizCode === ERR.PRODUCT.BRAND_VERSION_CONFLICT &&
        JSON.stringify(e.bizDetails) === JSON.stringify({ currentVersion: 9, expectedVersion: 3 }),
    );
  });
});

describe('assertCasVersion', () => {
  it('版本一致 → 不抛', () => {
    assert.doesNotThrow(() => assertCasVersion({ version: 3 }, BRAND_CAS, 3));
  });

  it('无行 → NOT_FOUND', () => {
    assert.throws(
      () => assertCasVersion(null, BRAND_CAS, 3),
      (e: { bizCode?: string }) => e.bizCode === ERR.PRODUCT.BRAND_NOT_FOUND,
    );
  });

  it('版本不一致 → 冲突，details 带 currentVersion/expectedVersion', () => {
    assert.throws(
      () => assertCasVersion({ version: 9 }, BRAND_CAS, 3),
      (e: { bizCode?: string; bizDetails?: unknown }) =>
        e.bizCode === ERR.PRODUCT.BRAND_VERSION_CONFLICT &&
        JSON.stringify(e.bizDetails) === JSON.stringify({ currentVersion: 9, expectedVersion: 3 }),
    );
  });
});

describe('throwVersionConflict', () => {
  it('统一 details 形状', () => {
    assert.throws(
      () =>
        throwVersionConflict({
          domain: 'unit',
          code: ERR.PRODUCT.UNIT_VERSION_CONFLICT,
          message: '冲突',
          currentVersion: 5,
          expectedVersion: 4,
        }),
      (e: { bizDetails?: unknown }) =>
        JSON.stringify(e.bizDetails) === JSON.stringify({ currentVersion: 5, expectedVersion: 4 }),
    );
  });
});
