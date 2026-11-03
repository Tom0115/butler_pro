import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { firstValueFrom, of, throwError, type Observable } from 'rxjs';
import { delay, mergeMap } from 'rxjs/operators';
import { RequestTimeoutException } from '@nestjs/common';
import type { CallHandler, ExecutionContext } from '@nestjs/common';
import { TimeoutInterceptor } from './timeout.interceptor.js';

/**
 * 请求级超时兜底（2026-10-22 审计）。
 *
 * 为什么需要：Prisma 的 statement_timeout 只管**数据库**；一条请求可能卡在
 * 非 DB 的地方（第三方探测、未 resolve 的 await、大循环同步计算），把连接占死。
 * 本拦截器把"整条请求超时"变成可读的 408 语义（由全局过滤器转成业务码），
 * 而不是让客户端一直等到自己超时、服务端继续积压。
 */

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
    const it = new TimeoutInterceptor(50); // 直接传毫秒数（@Optional 注入，单测可绕开 DI）
    const out = await firstValueFrom(it.intercept(ctxOf(), handler(of({ id: 1 }))));
    assert.deepEqual(out, { id: 1 });
  });

  it('业务异常原样透传（不能被超时逻辑吞掉或改写）', async () => {
    const it = new TimeoutInterceptor(50); // 直接传毫秒数（@Optional 注入，单测可绕开 DI）
    const boom = new Error('业务失败');
    await assert.rejects(
      () => firstValueFrom(it.intercept(ctxOf(), handler(throwError(() => boom)))),
      /业务失败/,
    );
  });

  it('超时抛 RequestTimeoutException（而非裸 TimeoutError）', async () => {
    const it = new TimeoutInterceptor(50); // 直接传毫秒数（@Optional 注入，单测可绕开 DI）
    // 用 rxjs 构造一个永不 emit 的流，模拟 handler 卡死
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
    const it = new TimeoutInterceptor(50); // 直接传毫秒数（@Optional 注入，单测可绕开 DI）
    const slowOk = of('ok').pipe(delay(50));
    const out = await firstValueFrom(it.intercept(ctxOf(), handler(slowOk)));
    assert.equal(out, 'ok');
  });

  /**
   * 预算口径（2026-11-03）：45s 必须覆盖**整条请求**。守卫消耗掉的预算要在这里被扣掉，
   * 否则「守卫 3×statement_timeout + handler 45s」= 单请求占连接 135s，而浏览器 60s 就放弃了。
   */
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
