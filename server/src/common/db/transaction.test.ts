import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Prisma } from '../../generated/prisma-client/client.js';
import { runInSavepoint, runWithConcurrencyRetry } from './transaction.js';

function makeTx() {
  const sql: string[] = [];
  const tx = {
    async $executeRawUnsafe(s: string) {
      sql.push(s);
    },
  };
  return { tx, sql };
}

function deadlock(): Prisma.PrismaClientKnownRequestError {
  return new Prisma.PrismaClientKnownRequestError('Transaction failed due to a write conflict or a deadlock', {
    code: 'P2034',
    clientVersion: 'test',
    meta: {},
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

describe('runWithConcurrencyRetry', () => {
  it('retries P2034 and then succeeds', async () => {
    let calls = 0;
    const result = await runWithConcurrencyRetry(async () => {
      calls += 1;
      if (calls < 3) throw deadlock();
      return 'ok';
    });
    assert.equal(result, 'ok');
    assert.equal(calls, 3);
  });

  it('gives up after 3 attempts', async () => {
    let calls = 0;
    await assert.rejects(
      () =>
        runWithConcurrencyRetry(async () => {
          calls += 1;
          throw deadlock();
        }),
      (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2034',
    );
    assert.equal(calls, 3);
  });

  it('does not retry non-conflict errors', async () => {
    let calls = 0;
    await assert.rejects(
      () =>
        runWithConcurrencyRetry(async () => {
          calls += 1;
          throw new Error('boom');
        }),
      /boom/,
    );
    assert.equal(calls, 1);
  });
});
