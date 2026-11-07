import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { firstValueFrom, throwError, of, type Observable } from 'rxjs';
import type { CallHandler, ExecutionContext } from '@nestjs/common';
import { ResponseInterceptor } from '../interceptors/response.interceptor.js';
import { releaseIdempotencySlot } from './idempotency.guard.js';



interface DeleteCall {
  where: { scope: string; key: string; status: string };
}

function fakePrisma(opts: { failDelete?: boolean } = {}) {
  const calls: DeleteCall[] = [];
  const updates: unknown[] = [];
  return {
    calls,
    updates,
    idempotencyKey: {
      deleteMany: async (args: unknown) => {
        calls.push(args as DeleteCall);
        if (opts.failDelete) throw new Error('db down');
        return { count: 1 };
      },

      updateMany: async (args: unknown) => {
        updates.push(args);
        return { count: 1 };
      },
    },
  };
}

function ctxWith(req: Record<string, unknown>) {
  return {
    switchToHttp: () => ({
      getResponse: () => ({ statusCode: 200, status: () => undefined }),
      getRequest: () => req,
    }),


    getHandler: () => () => undefined,
    getClass: () => class {},
  } as unknown as ExecutionContext;
}



const fakeReflector = () =>
  ({
    getAllAndOverride: () => undefined,
  }) as unknown as import('@nestjs/core').Reflector;
const handler = (obs: Observable<unknown>): CallHandler => ({
  handle: () => obs,
});

describe('releaseIdempotencySlot', () => {
  it('只删 (scope,key) 的 pending 行', async () => {
    const prisma = fakePrisma();
    await releaseIdempotencySlot(prisma, 'POST /api/sale/create', 'k1');
    assert.deepEqual(prisma.calls, [
      { where: { scope: 'POST /api/sale/create', key: 'k1', status: 'pending' } },
    ]);
  });

  it('释放失败只记 warn，不向外抛（不能掩盖原始业务异常）', async () => {
    const prisma = fakePrisma({ failDelete: true });
    await assert.doesNotReject(() => releaseIdempotencySlot(prisma, 's', 'k'));
  });

  it('prisma 缺省时 no-op', async () => {
    await assert.doesNotReject(() => releaseIdempotencySlot(undefined, 's', 'k'));
    await assert.doesNotReject(() => releaseIdempotencySlot(null, 's', 'k'));
  });
});

describe('ResponseInterceptor 幂等收尾', () => {
  it('业务失败 → 删除 pending 占位，并把原异常原样抛给过滤器', async () => {
    const prisma = fakePrisma();
    const interceptor = new ResponseInterceptor(prisma as never, fakeReflector());
    const req = { idempotency: { scope: 'POST /api/sale/create', key: 'k-fail' } };
    const out = interceptor.intercept(ctxWith(req), handler(throwError(() => new Error('boom'))));
    await assert.rejects(() => firstValueFrom(out), /boom/);
    assert.deepEqual(prisma.calls, [
      { where: { scope: 'POST /api/sale/create', key: 'k-fail', status: 'pending' } },
    ]);
    assert.equal(prisma.updates.length, 0, '失败路径不得回填 completed');
  });

  it('成功 → 回填 completed，不删占位', async () => {
    const prisma = fakePrisma();
    const interceptor = new ResponseInterceptor(prisma as never, fakeReflector());
    const req = {
      idempotency: { scope: 'POST /api/sale/create', key: 'k-ok', requestHash: 'h-ok' },
    };
    const out = interceptor.intercept(ctxWith(req), handler(of({ id: 1 })));
    const payload = await firstValueFrom(out);
    assert.deepEqual(payload, { code: 'OK', message: '', data: { id: 1 } });
    assert.equal(prisma.calls.length, 0, '成功路径不得删除占位');
    assert.equal(prisma.updates.length, 1);

    assert.deepEqual(prisma.updates[0], {
      where: {
        scope: 'POST /api/sale/create',
        key: 'k-ok',
        status: 'pending',
        requestHash: 'h-ok',
      },
      data: { status: 'completed', response: JSON.stringify({ code: 'OK', message: '', data: { id: 1 } }) },
    });
  });

  it('未带幂等键的请求：成功失败都不碰幂等表', async () => {
    const prisma = fakePrisma();
    const interceptor = new ResponseInterceptor(prisma as never, fakeReflector());
    const out = interceptor.intercept(ctxWith({}), handler(throwError(() => new Error('x'))));
    await assert.rejects(() => firstValueFrom(out), /x/);
    assert.equal(prisma.calls.length, 0);
    assert.equal(prisma.updates.length, 0);
  });
});
