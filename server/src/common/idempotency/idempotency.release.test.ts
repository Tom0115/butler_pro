import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { firstValueFrom, throwError, of, type Observable } from 'rxjs';
import type { CallHandler, ExecutionContext } from '@nestjs/common';
import { ResponseInterceptor } from '../interceptors/response.interceptor.js';
import { releaseIdempotencySlot } from './idempotency.guard.js';

/**
 * 幂等占位释放（2026-10-22 审计补口）：
 * 业务失败后必须删掉 pending 占位，否则同一提交意图的重试被自己的幂等键挡住 24h。
 * 覆盖：成功路径不删 / 失败路径删 / 只删 pending / 释放失败不掩盖原异常。
 */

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
      // 回填是条件写（2026-11-03）：updateMany + status/指纹条件，count=0 表示占位已被回收，只留痕不覆盖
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
    // ResponseInterceptor 现在会读 @RawResponse 元数据（reflector.getAllAndOverride），
    // 需要这两个方法存在；fakeReflector 恒返回 undefined = 走正常包装路径。
    getHandler: () => () => undefined,
    getClass: () => class {},
  } as unknown as ExecutionContext;
}


/** Reflector 桩：默认所有端点非 RawResponse（返回 undefined） */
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
    // 回填必须在响应写出前完成（concatMap 串行），且只写自己那份 pending 占位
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
