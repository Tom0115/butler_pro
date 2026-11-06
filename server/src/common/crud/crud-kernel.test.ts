import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ERR } from '@butler/api-contracts';
import { Prisma } from '../../generated/prisma-client/client.js';
import { runWithIdempotency } from '../idempotency/idempotency.complete.js';
import { withWriteTx } from './write-tx.js';
import { finishWrite } from './complete.js';
import { requireCasRow, throwVersionConflict } from './cas.js';

// 内核三件的契约测试：它们自己没有业务，但被四个域共用——一旦悄悄退化（不传 options、不回填、
// 冲突不带 details），15 个写方法会同时失去保护，而各域单测都是打桩的，未必发现。

function uniqueError(target = 'name') {
  // guardDb 的 isUniqueViolation 用 instanceof 判定（Prisma 7），普通 mock 对象不会被认出来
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
    // 无请求上下文时就是 Prisma 默认值（探针/脚本路径行为不变）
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
    await withWriteTx(db as never, { context: 't' }, async () => 1, {
      txOptions: { maxWait: 3_000, timeout: 10_000 },
    });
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

describe('finishWrite', () => {
  const makeStore = () => {
    const writes: Array<{ status: string; response: string }> = [];
    return {
      writes,
      store: {
        idempotencyKey: {
          updateMany: async (args: { data: { status: string; response: string } }) => {
            writes.push(args.data);
            return { count: 1 };
          },
        },
      },
    };
  };

  it('无请求上下文时是 no-op，但仍返回原值', async () => {
    const { writes, store } = makeStore();
    const out = await finishWrite(store as never, { id: 1 });
    assert.deepEqual(out, { id: 1 });
    assert.equal(writes.length, 0);
  });

  it('有上下文时写 completed 并把响应体包成信封，返回同一份值', async () => {
    const { writes, store } = makeStore();
    const out = await runWithIdempotency(
      { scope: 'POST /x', key: 'k1', requestHash: 'h1' },
      () => finishWrite(store as never, { id: 7 }),
    );
    assert.deepEqual(out, { id: 7 });
    assert.equal(writes.length, 1);
    assert.equal(writes[0].status, 'completed');
    assert.deepEqual(JSON.parse(writes[0].response), { code: ERR.OK, message: '', data: { id: 7 } });
  });
});

describe('requireCasRow', () => {
  it('有行直接返回', async () => {
    const row = await requireCasRow([{ id: 1 }], async () => null, {
      domain: 'brand',
      notFound: { code: ERR.PRODUCT.BRAND_NOT_FOUND, message: '不存在' },
      conflict: { code: ERR.PRODUCT.BRAND_VERSION_CONFLICT, message: '冲突' },
      expectedVersion: 3,
    });
    assert.deepEqual(row, { id: 1 });
  });

  it('空数组 + 行已没了 → NOT_FOUND', async () => {
    await assert.rejects(
      requireCasRow([], async () => null, {
        domain: 'brand',
        notFound: { code: ERR.PRODUCT.BRAND_NOT_FOUND, message: '不存在' },
        conflict: { code: ERR.PRODUCT.BRAND_VERSION_CONFLICT, message: '冲突' },
        expectedVersion: 3,
      }),
      (e: { bizCode?: string }) => e.bizCode === ERR.PRODUCT.BRAND_NOT_FOUND,
    );
  });

  it('空数组 + 行还在 → 版本冲突，details 带 currentVersion/expectedVersion', async () => {
    await assert.rejects(
      requireCasRow([], async () => ({ version: 9 }), {
        domain: 'brand',
        notFound: { code: ERR.PRODUCT.BRAND_NOT_FOUND, message: '不存在' },
        conflict: { code: ERR.PRODUCT.BRAND_VERSION_CONFLICT, message: '冲突' },
        expectedVersion: 3,
      }),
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
