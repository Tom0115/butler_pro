import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ERR } from '@butler/api-contracts';
import { Prisma } from '../../generated/prisma-client/client.js';
import { withWriteTx } from './write-tx.js';
import { assertCasVersion, requireCasRow, throwVersionConflict } from './cas.js';

function uniqueError(target = 'name') {

  return new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
    code: 'P2002',
    clientVersion: 'test',
    meta: { target: [target] },
  });
}

describe('withWriteTx', () => {
  it('把 tx 交给 work，并按 businessTxOptions() 开事务；返回值透传', async () => {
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

    assert.deepEqual(calls[0], { maxWait: 2_000, timeout: 5_000 });
  });

  it('config.txOptions 覆盖默认（分类结构锁用它把 lock_timeout 纳入 timeout）', async () => {
    let seen: unknown;
    const db = {
      $transaction: async <R>(fn: (tx: unknown) => Promise<R>, opts?: unknown) => {
        seen = opts;
        return fn({});
      },
    };
    await withWriteTx(
      db as never,
      { context: 't', txOptions: { maxWait: 3_000, timeout: 10_000 } },
      async () => 1,
    );
    assert.deepEqual(seen, { maxWait: 3_000, timeout: 10_000 });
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
});

const BRAND_CAS = {
  domain: 'brand',
  notFound: { code: ERR.PRODUCT.BRAND_NOT_FOUND, message: '不存在' },
  conflict: { code: ERR.PRODUCT.BRAND_VERSION_CONFLICT, message: '冲突' },
};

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
