import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  ORDER_NO_MAX_ATTEMPTS,
  orderNoRetryDelay,
  retryOnOrderNoConflict,
} from './order-no.js';
import { Prisma } from '../../generated/prisma-client/client.js';

// 单号冲突重试策略单测（2026-10-21 审计加固）：
// 原实现固定 3 次、无退避 —— 实测 10 并发 create 只有 3~4 个成功，其余被误报成
// "数据已存在或与现有数据冲突"（用户没撞任何数据，只是系统没挤出唯一单号）。
// 本文件锚定新策略的语义，避免有人把重试次数调回去或删掉退避。

/** 构造一个真实的 P2002（走 isUniqueConflict 的类型判断路径） */
function p2002(): Prisma.PrismaClientKnownRequestError {
  return new Prisma.PrismaClientKnownRequestError('unique violation', {
    code: 'P2002',
    clientVersion: 'test',
  });
}

describe('orderNoRetryDelay（退避策略）', () => {
  it('退避随尝试次数递增（不是固定间隔）', () => {
    const d0 = orderNoRetryDelay(0);
    const d5 = orderNoRetryDelay(5);
    const d9 = orderNoRetryDelay(9);
    assert.ok(d5 > d0, `第 5 次(${d5}ms)应大于第 1 次(${d0}ms)`);
    assert.ok(d9 > d5, `第 9 次(${d9}ms)应大于第 5 次(${d5}ms)`);
  });

  it('含抖动（同一 attempt 多次调用不全等）', () => {
    const v = new Set(Array.from({ length: 20 }, () => orderNoRetryDelay(5)));
    assert.ok(v.size > 1, '应存在抖动，否则并发重试会同时醒来继续碰撞');
  });

  it('退避量级受控（不会把请求挂太久）', () => {
    // 全部 9 次退避之和应在 1.5s 内（实测 25ms 档累积约 1.1s）
    const total = Array.from({ length: ORDER_NO_MAX_ATTEMPTS - 1 }, (_, i) => orderNoRetryDelay(i)).reduce(
      (a, b) => a + b,
      0,
    );
    assert.ok(total < 1500, `累积退避 ${total}ms 应 < 1500ms`);
  });
});

describe('retryOnOrderNoConflict（重试语义）', () => {
  it('首次即成功：只执行一次', async () => {
    let calls = 0;
    const r = await retryOnOrderNoConflict(async () => {
      calls++;
      return 'ok';
    });
    assert.equal(r, 'ok');
    assert.equal(calls, 1);
  });

  it('P2002 后重试并最终成功', async () => {
    let calls = 0;
    const r = await retryOnOrderNoConflict(async () => {
      calls++;
      if (calls < 3) throw p2002();
      return `ok-after-${calls}`;
    });
    assert.equal(r, 'ok-after-3');
    assert.equal(calls, 3);
  });

  it('连续 P2002 达上限后抛出原错误（不吞异常）', async () => {
    let calls = 0;
    await assert.rejects(
      () =>
        retryOnOrderNoConflict(async () => {
          calls++;
          throw p2002();
        }),
      (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002',
    );
    assert.equal(calls, ORDER_NO_MAX_ATTEMPTS, `应尝试 ${ORDER_NO_MAX_ATTEMPTS} 次`);
  });

  it('非 P2002 异常立即上抛（不做无谓重试）', async () => {
    let calls = 0;
    await assert.rejects(
      () =>
        retryOnOrderNoConflict(async () => {
          calls++;
          throw new Error('业务错误');
        }),
      /业务错误/,
    );
    assert.equal(calls, 1, '非唯一冲突不应重试');
  });

  it('重试次数上限已从 3 提升（回归防线）', () => {
    assert.ok(
      ORDER_NO_MAX_ATTEMPTS >= 8,
      `上限 ${ORDER_NO_MAX_ATTEMPTS} 过低：10 并发实测会失败，至少 8 次`,
    );
  });
});
