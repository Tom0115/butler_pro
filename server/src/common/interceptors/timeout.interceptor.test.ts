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
});
