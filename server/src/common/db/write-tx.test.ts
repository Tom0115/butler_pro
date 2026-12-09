import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ERR } from '@butler/api-contracts';
import { Prisma } from '../../generated/prisma-client/client.js';
import { logger } from '../logger/logger.js';
import { runInSavepoint, withWriteTx } from './write-tx.js';

function makeTx() {
  const sql: string[] = [];
  const tx = {
    async $executeRawUnsafe(s: string) {
      sql.push(s);
    },
  };
  return { tx, sql };
}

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

function rawSyntaxError() {
  return new Prisma.PrismaClientKnownRequestError('syntax error', {
    code: 'P2010',
    clientVersion: 'test',
    meta: { code: '42601' },
  });
}

describe('runInSavepoint', () => {
  it('合法名：SAVEPOINT → work → RELEASE，返回值透传', async () => {
    const { tx, sql } = makeTx();
    const out = await runInSavepoint(tx as never, 'row_1', async () => 7);
    assert.equal(out, 7);
    assert.deepEqual(sql, ['SAVEPOINT sp_row_1', 'RELEASE SAVEPOINT sp_row_1']);
  });

  it('work 抛错：ROLLBACK TO 后重抛原错', async () => {
    const { tx, sql } = makeTx();
    const boom = new Error('行失败');
    await assert.rejects(
      runInSavepoint(tx as never, 'row_1', async () => {
        throw boom;
      }),
      (e: unknown) => e === boom,
    );
    assert.deepEqual(sql, ['SAVEPOINT sp_row_1', 'ROLLBACK TO SAVEPOINT sp_row_1']);
  });

  it('非法名：任何 SQL 发出前即抛，不触碰连接', async () => {
    const { tx, sql } = makeTx();
    await assert.rejects(
      runInSavepoint(tx as never, 'a; DROP TABLE x', async () => 1),
      /非法 savepoint 名/,
    );
    assert.deepEqual(sql, []);
  });
});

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

  it('域级映射生效：P2002 翻成登记的 BizException', async () => {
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

  it('重试 = 重跑整段 work：第二次尝试拿到全新 tx 且首次副作用不残留', async () => {
    const seq: string[] = [];
    let attempts = 0;
    const db = {
      $transaction: async <R>(fn: (tx: unknown) => Promise<R>) => {
        attempts += 1;
        const tx = { id: `tx-${attempts}` };
        if (attempts === 1) {
          await fn(tx);
          throw writeConflictError();
        }
        return fn(tx);
      },
    };
    const out = await withWriteTx(db as never, { context: 't' }, async (tx) => {
      seq.push(`work:${(tx as unknown as { id: string }).id}`);
      return 'ok';
    });
    assert.equal(out, 'ok');
    assert.equal(attempts, 2);
    assert.deepEqual(seq, ['work:tx-1', 'work:tx-2']);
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

  it('非并发错误不重试：事务只开一次，原样直通不翻译', async () => {
    let attempts = 0;
    const boom = new Error('boom');
    const db = {
      $transaction: async () => {
        attempts += 1;
        throw boom;
      },
    };
    await assert.rejects(
      withWriteTx(db as never, { context: 't' }, async () => 1),
      (e: unknown) => e === boom,
    );
    assert.equal(attempts, 1);
  });

  it('P2010 非并发原因（语法错 42601）不重试且原样直通（坑 124 判据）', async () => {
    let attempts = 0;
    const db = {
      $transaction: async () => {
        attempts += 1;
        throw rawSyntaxError();
      },
    };
    await assert.rejects(
      withWriteTx(db as never, { context: 't' }, async () => 1),
      (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2010',
    );
    assert.equal(attempts, 1);
  });

  it('翻译路径日志带 [tx:context] origin 标签（与 guardDb 路径区分）', async () => {
    const lines: string[] = [];
    const original = logger.warn;
    logger.warn = (msg: string) => {
      lines.push(msg);
    };
    const db = {
      $transaction: async () => {
        throw uniqueError();
      },
    };
    try {
      await assert.rejects(
        withWriteTx(
          db as never,
          { unique: { code: ERR.DICTIONARY.BRAND_EXISTS, message: '品牌名称已存在' }, context: 'orderCreate' },
          async () => 1,
        ),
        (e: { bizCode?: string }) => e.bizCode === ERR.DICTIONARY.BRAND_EXISTS,
      );
    } finally {
      logger.warn = original;
    }
    assert.ok(lines[0]?.startsWith('[tx:orderCreate] '), lines[0]);
  });
});
