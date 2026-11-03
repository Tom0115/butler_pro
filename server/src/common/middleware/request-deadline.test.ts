import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { NextFunction, Request } from 'express';
import {
  BudgetExhaustedError,
  remainingMs,
  requestDeadlineMiddleware,
  withBudget,
} from './request-deadline.js';
import { metrics } from '../metrics/metrics.js';

/**
 * 请求级预算（2026-11-03）：45s 必须覆盖**整条请求**而不只是 handler。
 *
 * 这里锁三件事：没有 deadline 时一切直通（单测/内部调用不受影响）、预算为 0 时连 work 都不启动、
 * 超预算时抛类型化错误且被放弃的那一路不会变成 unhandledRejection（那会被进程守卫当致命错误杀掉）。
 */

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

describe('withBudget', () => {
  it('无 deadline 时直通并透传结果', async () => {
    assert.equal(await withBudget(reqOf(), 't', async () => 42), 42);
  });

  it('预算为 0 时连 work 都不启动', async () => {
    let started = false;
    await assert.rejects(
      () =>
        withBudget(reqOf(Date.now() - 1), 'idempotency:occupy', async () => {
          started = true;
          return 1;
        }),
      (e: unknown) => {
        assert.ok(e instanceof BudgetExhaustedError);
        assert.equal(e.stage, 'idempotency:occupy');
        return true;
      },
    );
    assert.equal(started, false, '预算已耗尽仍启动工作 = 给「结果没人收」的写开了一道门');
  });

  it('超过预算抛 BudgetExhaustedError 并计入指标', async () => {
    const req = reqOf(Date.now() + 10);
    const at = Date.now();
    await assert.rejects(
      () => withBudget(req, 'idempotency:reclaim', () => new Promise((r) => setTimeout(r, 200))),
      (e: unknown) => e instanceof BudgetExhaustedError && e.stage === 'idempotency:reclaim',
    );
    assert.ok(Date.now() - at < 150, '必须在预算处就返回，而不是等被放弃的那一路跑完');
    assert.match(metrics.render(), /request_budget_exhausted_total\{stage="idempotency:reclaim"\} 1/);
  });

  it('被放弃的那一路迟到 reject 不算 unhandledRejection', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (e: unknown) => unhandled.push(e);
    process.on('unhandledRejection', onUnhandled);
    try {
      await assert.rejects(
        () =>
          withBudget(reqOf(Date.now() + 10), 'idempotency:lookup', async () => {
            await new Promise((r) => setTimeout(r, 60));
            throw new Error('迟到的失败（被测请求早就返回了）');
          }),
        (e: unknown) => e instanceof BudgetExhaustedError,
      );
      // 给被放弃的 promise 留出 reject 的时间窗，再确认没有人报 unhandled
      await new Promise((r) => setTimeout(r, 120));
      assert.deepEqual(unhandled, []);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });
});
