import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { NextFunction, Request, Response } from 'express';
import { requestIdMiddleware } from './request-id.middleware.js';
import { requestAls, getRequestId } from '../logger/request-context.js';

/**
 * requestId 中间件单测（2026-10-27 审计补口）。
 *
 * 为什么必须测：requestId 是「用户报障 → 那一行日志」的唯一线索，靠 ALS 隐式贯穿，
 * 断了不会报错，只会让整批日志静默失去串联能力（回想 500 响应里的
 * 「编号 1a2b3c4d」——那个短码就是在这里生成的，丢了等于用户报的号查不到）。
 * 锁死四件事：
 * 1. 响应头 X-Request-Id 一定写入且是 16 位十六进制
 * 2. ALS 上下文在 next() 执行期间可用（后续 handler 才能自动带 rid）
 * 3. 每个请求一个新 id（不能复用模块级常量）
 * 4. 绝不采信客户端传入的 X-Request-Id（否则可伪造/注入，取证链失效）
 */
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
    // next() 已同步返回，run 的回调结束 → 外部上下文应为空
    assert.equal(getRequestId(), null);
  });

  it('始终用服务端生成的 id，不采信客户端传入的 X-Request-Id（防日志注入/伪造）', () => {
    // 客户端可控的 header 若被直接写进日志，可以注入换行/伪造其它请求的 rid，
    // 让"按 rid 串联"这条取证链失效。这里锁死"永远新生成"。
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

// 让 requestAls 的导入被使用（tsc noUnusedLocals 场景下也安全）
void requestAls;
