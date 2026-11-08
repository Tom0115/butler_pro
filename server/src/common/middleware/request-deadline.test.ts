import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { NextFunction, Request } from 'express';
import { remainingMs, requestDeadlineMiddleware } from './request-deadline.js';

function reqOf(deadlineAt?: number): Request {
  return { method: 'POST', baseUrl: '/api', path: '/product/create', deadlineAt } as unknown as Request;
}

describe('requestDeadlineMiddleware', () => {
  it('把绝对截止时间与总预算盖到请求上', () => {
    const req = reqOf();
    let called = false;
    requestDeadlineMiddleware(1500)(req, {} as never, (() => {
      called = true;
    }) as NextFunction);
    const budgeted = req as unknown as { deadlineAt: number; budgetMs: number };
    assert.equal(called, true, 'next 必须被调用，否则请求挂在中间件里');
    assert.equal(budgeted.budgetMs, 1500);
    const left = budgeted.deadlineAt - Date.now();
    assert.ok(left > 1400 && left <= 1500, `剩余预算应接近 1500ms，实际 ${left}`);
  });
});

describe('remainingMs', () => {
  it('没有 deadline 时返回 null（调用方据此直通）', () => {
    assert.equal(remainingMs(reqOf()), null);
  });

  it('按绝对时间算剩余，过期钳到 0（不返回负数）', () => {
    const left = remainingMs(reqOf(Date.now() + 50));
    assert.ok(left != null && left > 0 && left <= 50, `实际 ${left}`);
    assert.equal(remainingMs(reqOf(Date.now() - 1)), 0);
  });
});
