import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Prisma, type PrismaClient } from '../../generated/prisma-client/client.js';
import { ERR } from '@butler/api-contracts';
import { BizException } from '../exceptions/biz.exception.js';
import { withIdempotency } from './with-idempotency.js';
import { hashIdempotencyRequest } from './request-hash.js';

interface StoredRow {
  userId: bigint;
  scope: string;
  key: string;
  requestHash: string;
  responseJson: unknown;
  httpStatus: number;
}

function p2002(): Prisma.PrismaClientKnownRequestError {
  return new Prisma.PrismaClientKnownRequestError('unique violation', {
    code: 'P2002',
    clientVersion: 'test',
    meta: { target: ['user_id', 'scope', 'key'] },
  });
}

class FakePrisma {
  rows = new Map<string, StoredRow>();
  workCalls = 0;
  raceWinner: StoredRow | null = null;
  private firstReadDone = false;

  private k(userId: bigint, scope: string, key: string): string {
    return `${userId}|${scope}|${key}`;
  }

  idempotencyKey = {
    findUnique: async (args: {
      where: { userId_scope_key: { userId: bigint; scope: string; key: string } };
    }) => {
      const w = args.where.userId_scope_key;
      if (!this.firstReadDone) {
        this.firstReadDone = true;
        return null;
      }
      return this.rows.get(this.k(w.userId, w.scope, w.key)) ?? null;
    },
    create: async (args: { data: StoredRow }) => {
      if (this.raceWinner) {
        this.rows.set(this.k(args.data.userId, args.data.scope, args.data.key), this.raceWinner);
        throw p2002();
      }
      const key = this.k(args.data.userId, args.data.scope, args.data.key);
      if (this.rows.has(key)) throw p2002();
      this.rows.set(key, args.data);
      return args.data;
    },
  };

  async $transaction<R>(fn: (tx: unknown) => Promise<R>, _opts?: unknown): Promise<R> {
    return fn({ idempotencyKey: this.idempotencyKey });
  }
}

const ctx = {
  userId: 1n,
  scope: 'sale:create',
  key: '11111111-1111-4111-8111-111111111111',
  requestHash: 'hash-a',
};

function asPrisma(fake: FakePrisma): PrismaClient {
  return fake as unknown as PrismaClient;
}

describe('withIdempotency', () => {
  it('首次提交：执行 work、落去重行并返回结果', async () => {
    const fake = new FakePrisma();
    const result = await withIdempotency(asPrisma(fake), ctx, async () => {
      fake.workCalls += 1;
      return { response: { id: 42 } };
    });
    assert.deepEqual(result, { id: 42 });
    assert.equal(fake.workCalls, 1);
    assert.equal(fake.rows.size, 1);
  });

  it('重放同键同内容：返回快照且不再执行 work', async () => {
    const fake = new FakePrisma();
    await withIdempotency(asPrisma(fake), ctx, async () => {
      fake.workCalls += 1;
      return { response: { id: 7 } };
    });
    const replay = await withIdempotency(asPrisma(fake), ctx, async () => {
      fake.workCalls += 1;
      return { response: { id: 999 } };
    });
    assert.deepEqual(replay, { id: 7 });
    assert.equal(fake.workCalls, 1);
  });

  it('prepare 只在首次执行，重放命中不调用 prepare', async () => {
    const fake = new FakePrisma();
    let prepareCalls = 0;
    const first = await withIdempotency(
      asPrisma(fake),
      ctx,
      async (_tx, prepared: string) => ({ response: { no: prepared } }),
      async () => {
        prepareCalls += 1;
        return 'NO-1';
      },
    );
    assert.deepEqual(first, { no: 'NO-1' });
    const replay = await withIdempotency(
      asPrisma(fake),
      ctx,
      async (_tx, prepared: string) => ({ response: { no: prepared } }),
      async () => {
        prepareCalls += 1;
        return 'NO-2';
      },
    );
    assert.deepEqual(replay, { no: 'NO-1' });
    assert.equal(prepareCalls, 1);
  });

  it('同键不同内容：抛 IDEMPOTENCY_KEY_REUSED', async () => {
    const fake = new FakePrisma();
    await withIdempotency(asPrisma(fake), ctx, async () => ({ response: { id: 1 } }));
    await assert.rejects(
      withIdempotency(asPrisma(fake), { ...ctx, requestHash: 'hash-b' }, async () => ({
        response: { id: 2 },
      })),
      (e: unknown) =>
        e instanceof BizException && e.bizCode === ERR.SYSTEM.IDEMPOTENCY_KEY_REUSED,
    );
  });

  it('并发撞 P2002：单次回读返回赢家快照，不抛错', async () => {
    const fake = new FakePrisma();
    fake.raceWinner = {
      userId: ctx.userId,
      scope: ctx.scope,
      key: ctx.key,
      requestHash: ctx.requestHash,
      responseJson: { id: 'winner' },
      httpStatus: 200,
    };
    const result = await withIdempotency(asPrisma(fake), ctx, async () => {
      fake.workCalls += 1;
      return { response: { id: 'loser' } };
    });
    assert.deepEqual(result, { id: 'winner' });
  });

  it('业务失败：异常透传且不落去重行', async () => {
    const fake = new FakePrisma();
    await assert.rejects(
      withIdempotency(asPrisma(fake), ctx, async () => {
        throw new Error('business boom');
      }),
      /business boom/,
    );
    assert.equal(fake.rows.size, 0);
  });
});

describe('hashIdempotencyRequest', () => {
  it('字段顺序无关', () => {
    const a = hashIdempotencyRequest({ b: 2, a: 1 });
    const b = hashIdempotencyRequest({ a: 1, b: 2 });
    assert.equal(a, b);
  });

  it('内容不同则摘要不同', () => {
    assert.notEqual(
      hashIdempotencyRequest({ a: 1 }),
      hashIdempotencyRequest({ a: 2 }),
    );
  });

  it('忽略 idempotencyKey 本身', () => {
    assert.equal(
      hashIdempotencyRequest({ a: 1, idempotencyKey: 'x' }),
      hashIdempotencyRequest({ a: 1, idempotencyKey: 'y' }),
    );
  });
});
