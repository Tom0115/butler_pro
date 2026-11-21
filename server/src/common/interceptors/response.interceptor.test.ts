import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { firstValueFrom, of } from 'rxjs';
import { StreamableFile } from '@nestjs/common';
import type { CallHandler, ExecutionContext } from '@nestjs/common';
import { ResponseInterceptor } from './response.interceptor.js';

function ctxWith(): ExecutionContext {
  const res = {
    statusCode: 200,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
  };
  return {
    switchToHttp: () => ({ getRequest: () => ({}), getResponse: () => res }),
    getHandler: () => function handler() {},
    getClass: () => class Controller {},
  } as unknown as ExecutionContext;
}

function interceptor() {
  return new ResponseInterceptor();
}

describe('ResponseInterceptor', () => {
  it('把业务返回值包成四字段信封', async () => {
    const payload = await firstValueFrom(
      interceptor().intercept(ctxWith(), { handle: () => of({ id: 1 }) } as CallHandler),
    );
    assert.deepEqual(payload, { code: 'OK', message: '', data: { id: 1 } });
  });

  it('201 CREATED 归一为 200', async () => {
    const ctx = ctxWith();
    const res = ctx.switchToHttp().getResponse() as { statusCode: number };
    res.statusCode = 201;
    await firstValueFrom(
      interceptor().intercept(ctx, { handle: () => of(null) } as CallHandler),
    );
    assert.equal(res.statusCode, 200);
  });

  it('StreamableFile 原样透传，不包信封', async () => {
    const file = new StreamableFile(Buffer.from('x'));
    const payload = await firstValueFrom(
      interceptor().intercept(ctxWith(), { handle: () => of(file) } as CallHandler),
    );
    assert.equal(payload, file);
  });

  it('handler 返回 undefined 时 data 落 null（四字段不缺键）', async () => {
    const payload = await firstValueFrom(
      interceptor().intercept(ctxWith(), { handle: () => of(undefined) } as CallHandler),
    );
    assert.deepEqual(payload, { code: 'OK', message: '', data: null });
  });
});
