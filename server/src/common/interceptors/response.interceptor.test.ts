import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { defer, firstValueFrom, of } from 'rxjs';
import type { CallHandler, ExecutionContext } from '@nestjs/common';
import { ResponseInterceptor } from './response.interceptor.js';
import { metrics } from '../metrics/metrics.js';
import { completeIdempotency } from '../idempotency/idempotency.complete.js';

/**
 * 幂等回填的单测（2026-11-03 审查补口）。
 *
 * 背景：markCompleted 原来是 `update({ where: { scope_key } })`——无状态、无内容条件。
 * 占位若在业务执行期间被租约回收（另一个请求接管）或被 24h 清理删掉，这次回填仍然会写进去，
 * 把新属主的响应换成自己的，直接破坏「一个键一个响应」。现在改成条件写（status='pending' + requestHash），
 * count=0 时只留痕不报错（不能因为记不上回放数据把已成功的业务报成失败）。
 */

type UpdateArgs = {
  where: Record<string, unknown>;
  data: Record<string, unknown>;
};

function interceptorFor(update: (args: UpdateArgs) => Promise<{ count: number }>) {
  const updateCalls: UpdateArgs[] = [];
  const prisma = {
    idempotencyKey: {
      updateMany: (args: UpdateArgs) => {
        updateCalls.push(args);
        return update(args);
      },
      deleteMany: () => Promise.resolve({ count: 1 }),
    },
  };
  const reflector = { getAllAndOverride: () => false };
  const interceptor = new ResponseInterceptor(prisma as never, reflector as never);
  return { interceptor, updateCalls };
}

const SLOT = { scope: 'POST /api/product/create u1', key: 'k-1', requestHash: 'hash-a' };

function ctxWith(slot?: Record<string, unknown>): ExecutionContext {
  const res = {
    statusCode: 200,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
  };
  const req = slot ? { idempotency: slot } : {};
  return {
    switchToHttp: () => ({ getRequest: () => req, getResponse: () => res }),
    getHandler: () => function handler() {},
    getClass: () => class Controller {},
  } as unknown as ExecutionContext;
}

// 计数器是模块级全局的：只比较本次前后差值，避免依赖测试执行顺序
function failureCount(): number {
  const line = metrics
    .render()
    .split('\n')
    .find((l) => l.startsWith('idempotency_complete_write_failures_total{'));
  return line ? Number(line.split(' ')[1]) : 0;
}

describe('ResponseInterceptor 幂等回填', () => {
  it('成功响应包成四字段信封，并按 (scope,key,status,指纹) 条件回填 completed', async () => {
    const { interceptor, updateCalls } = interceptorFor(() => Promise.resolve({ count: 1 }));
    const payload = await firstValueFrom(
      interceptor.intercept(ctxWith(SLOT), { handle: () => of({ id: 1 }) } as CallHandler),
    );
    assert.deepEqual(payload, { code: 'OK', message: '', data: { id: 1 } });
    assert.equal(updateCalls.length, 1);
    // 条件必须是「我自己那行还在 pending」——写死断言，避免以后又被改回无条件 update
    assert.deepEqual(updateCalls[0]!.where, {
      scope: SLOT.scope,
      key: SLOT.key,
      status: 'pending',
      requestHash: SLOT.requestHash,
    });
    assert.equal(updateCalls[0]!.data.status, 'completed');
    assert.equal(
      updateCalls[0]!.data.response,
      JSON.stringify({ code: 'OK', message: '', data: { id: 1 } }),
    );
  });

  it('占位已被回收/删除（count=0）→ 不覆盖他人响应，业务照常成功且留痕', async () => {
    const before = failureCount();
    const { interceptor } = interceptorFor(() => Promise.resolve({ count: 0 }));
    const payload = await firstValueFrom(
      interceptor.intercept(ctxWith(SLOT), { handle: () => of({ id: 2 }) } as CallHandler),
    );
    assert.deepEqual(payload, { code: 'OK', message: '', data: { id: 2 } }, '回填失败不能把成功报成失败');
    assert.equal(failureCount(), before + 1, '被条件拒绝必须计数（否则「没写进去」和「没问题」看起来一样）');
  });

  it('没有幂等槽（未带键/未声明 @Idempotent）→ 不碰数据库', async () => {
    const { interceptor, updateCalls } = interceptorFor(() => Promise.resolve({ count: 1 }));
    const payload = await firstValueFrom(
      interceptor.intercept(ctxWith(), { handle: () => of({ id: 3 }) } as CallHandler),
    );
    assert.deepEqual(payload, { code: 'OK', message: '', data: { id: 3 } });
    assert.equal(updateCalls.length, 0);
  });

  it('业务已在事务内回填（completed 置位）→ 拦截器不再写第二次', async () => {
    const { interceptor, updateCalls } = interceptorFor(() => Promise.resolve({ count: 1 }));
    // 事务客户端的回填：只在业务事务里调，模拟九段第 9 段
    const txCalls: UpdateArgs[] = [];
    const tx = {
      idempotencyKey: {
        updateMany: async (args: UpdateArgs) => {
          txCalls.push(args);
          return { count: 1 };
        },
      },
    };
    const payload = await firstValueFrom(
      interceptor.intercept(ctxWith(SLOT), {
        handle: () =>
          defer(async () => {
            await completeIdempotency(tx as never, { id: 4 });
            return { id: 4 };
          }),
      } as CallHandler),
    );
    assert.deepEqual(payload, { code: 'OK', message: '', data: { id: 4 } });
    assert.equal(txCalls.length, 1);
    assert.equal(updateCalls.length, 0, '事务内已回填，拦截器再写就是第二次写同一行');
  });
});
