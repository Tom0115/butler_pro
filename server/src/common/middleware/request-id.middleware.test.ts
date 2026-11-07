import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { NextFunction, Request, Response } from 'express';
import { requestIdMiddleware } from './request-id.middleware.js';
import { requestAls, getRequestId } from '../logger/request-context.js';


function makeReq(headers: Record<string, string> = {}) {
  return { headers } as unknown as Request;
}

function makeRes() {
  const headers: Record<string, string> = {};
  const res = {
    setHeader: (k: string, v: string) => {
      headers[k] = v;
    },
  } as unknown as Response;
  return { res, headers };
}

describe('requestIdMiddleware', () => {
  it('写入 16 位 X-Request-Id 并在 ALS 上下文内放行', () => {
    const req = makeReq();
    const { res, headers } = makeRes();
    let ridInsideNext: string | null = null;
    requestIdMiddleware(req, res, (() => {
      ridInsideNext = getRequestId();
    }) as NextFunction);

    const rid = headers['X-Request-Id'];
    assert.ok(rid, '响应头必须带 X-Request-Id');
    assert.match(rid!, /^[0-9a-f]{16}$/);
    assert.equal(ridInsideNext, rid, 'next() 执行期间 ALS 必须已就绪');
  });

  it('每个请求生成不同的 id（不能是模块级常量）', () => {
    const ids = new Set<string>();
    for (let i = 0; i < 5; i++) {
      const { res, headers } = makeRes();
      requestIdMiddleware(makeReq(), res, (() => undefined) as NextFunction);
      ids.add(headers['X-Request-Id']!);
    }
    assert.equal(ids.size, 5);
  });

  it('请求结束后 ALS 上下文不残留（避免串到下一个请求）', () => {
    const { res } = makeRes();
    requestIdMiddleware(makeReq(), res, (() => undefined) as NextFunction);

    assert.equal(getRequestId(), null);
  });

  it('始终用服务端生成的 id，不采信客户端传入的 X-Request-Id（防日志注入/伪造）', () => {


    const { res, headers } = makeRes();
    requestIdMiddleware(
      makeReq({ 'x-request-id': 'attacker-supplied\n{"level":"error"}' }),
      res,
      (() => undefined) as NextFunction,
    );
    assert.notEqual(headers['X-Request-Id'], 'attacker-supplied\n{"level":"error"}');
    assert.match(headers['X-Request-Id']!, /^[0-9a-f]{16}$/);
  });
});


void requestAls;
