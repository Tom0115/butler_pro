import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { firstValueFrom, of, throwError, type Observable } from 'rxjs';
import { delay, mergeMap } from 'rxjs/operators';
import { RequestTimeoutException } from '@nestjs/common';
import type { CallHandler, ExecutionContext } from '@nestjs/common';
import { TimeoutInterceptor } from './timeout.interceptor.js';



function ctxOf(url = '/api/sale/create') {
  return {
    switchToHttp: () => ({
      getRequest: () => ({ method: 'POST', originalUrl: url }),
      getResponse: () => ({ statusCode: 200 }),
    }),
  } as unknown as ExecutionContext;
}

const handler = (obs: Observable<unknown>): CallHandler => ({
  handle: () => obs,
});

describe('TimeoutInterceptor', () => {
  it('正常响应原样通过（不被改写）', async () => {
    const it = new TimeoutInterceptor(50);
    const out = await firstValueFrom(it.intercept(ctxOf(), handler(of({ id: 1 }))));
    assert.deepEqual(out, { id: 1 });
  });

  it('业务异常原样透传（不能被超时逻辑吞掉或改写）', async () => {
    const it = new TimeoutInterceptor(50);
    const boom = new Error('业务失败');
    await assert.rejects(
      () => firstValueFrom(it.intercept(ctxOf(), handler(throwError(() => boom)))),
      /业务失败/,
    );
  });

  it('超时抛 RequestTimeoutException（而非裸 TimeoutError）', async () => {
    const it = new TimeoutInterceptor(50);

    const never = of(null).pipe(mergeMap(() => new Promise<never>(() => undefined)));
    await assert.rejects(
      async () => firstValueFrom(it.intercept(ctxOf(), handler(never))),
      (e: unknown) => {
        assert.ok(e instanceof RequestTimeoutException, `实际类型: ${(e as Error)?.constructor?.name}`);
        assert.match((e as Error).message, /请求处理超过/);
        return true;
      },
    );
  });

  it('慢但在阈值内的响应不误判', async () => {
    const it = new TimeoutInterceptor(50);
    const slowOk = of('ok').pipe(delay(50));
    const out = await firstValueFrom(it.intercept(ctxOf(), handler(slowOk)));
    assert.equal(out, 'ok');
  });


  it('有 deadline 时按剩余预算掐断，而不是等满固定值', async () => {
    const it = new TimeoutInterceptor(5000);
    const ctx = {
      switchToHttp: () => ({
        getRequest: () => ({
          method: 'POST',
          originalUrl: '/api/product/create',
          deadlineAt: Date.now() + 60,
        }),
        getResponse: () => ({ statusCode: 200 }),
      }),
    } as unknown as ExecutionContext;
    const never = of(null).pipe(mergeMap(() => new Promise<never>(() => undefined)));
    const at = Date.now();
    await assert.rejects(
      async () => firstValueFrom(it.intercept(ctx, handler(never))),
      (e: unknown) => {
        assert.ok(e instanceof RequestTimeoutException, `实际类型: ${(e as Error)?.constructor?.name}`);
        assert.match((e as Error).message, /请求处理超过 0\.\d{2} 秒/);
        return true;
      },
    );
    assert.ok(Date.now() - at < 400, '必须用剩余预算（~60ms）掐断，而不是等满 5s');
  });

  it('预算在进入 handler 前就已耗尽 → 直接超时，不启动业务', async () => {
    const it = new TimeoutInterceptor(5000);
    let started = false;
    const ctx = {
      switchToHttp: () => ({
        getRequest: () => ({
          method: 'POST',
          originalUrl: '/api/product/create',
          deadlineAt: Date.now() - 1,
        }),
        getResponse: () => ({ statusCode: 200 }),
      }),
    } as unknown as ExecutionContext;
    const tracked = {
      handle: () => {
        started = true;
        return of('ok');
      },
    } as CallHandler;
    await assert.rejects(
      async () => firstValueFrom(it.intercept(ctx, tracked)),
      (e: unknown) => e instanceof RequestTimeoutException,
    );
    assert.equal(started, false, '预算耗尽后还启动业务 = 又一条「结果没人收」的写');
  });
});
