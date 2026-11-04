import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ERR } from '@butler/api-contracts';
import { BizException } from '../exceptions/biz.exception.js';
import {
  completeIdempotency,
  runWithIdempotency,
  type IdempotencyCompleteStore,
} from './idempotency.complete.js';

/**
 * 事务内回填的单测（2026-11-04）。
 *
 * 不变量：
 * 1. 只有带着幂等上下文（拦截器 defer 里 runWithIdempotency 建立）时才写；无上下文是 no-op，不是错误；
 * 2. 写是**条件写**：只覆盖自己那份 pending 占位（status + requestHash），不碰别人的响应；
 * 3. 同一请求只写一次（completed 置位后调用直接返回）；
 * 4. count=0 = 占位已被租约回收 → 抛错让事务回滚，宁可整笔重来也不能双写。
 */

const SLOT = { scope: 'POST /api/product/brand/create u1', key: 'k-1', requestHash: 'hash-a' };

function stubStore(count = 1) {
  const calls: Array<{ where: Record<string, unknown>; data: Record<string, unknown> }> = [];
  const store = {
    idempotencyKey: {
      updateMany: async (args: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
        calls.push(args);
        return { count };
      },
    },
  } as unknown as IdempotencyCompleteStore;
  return { store, calls };
}

describe('completeIdempotency', () => {
  it('无上下文（单测直调 / 未声明 @Idempotent 的端点）→ 不写库', async () => {
    const { store, calls } = stubStore();
    await completeIdempotency(store, { id: 1 });
    assert.equal(calls.length, 0);
  });

  it('有上下文 → 条件写 completed，响应体是四字段信封（回放时原样返回）', async () => {
    const { store, calls } = stubStore();
    await runWithIdempotency(SLOT, () => completeIdempotency(store, { id: 7, name: '正泰' }));
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0]!.where, {
      scope: SLOT.scope,
      key: SLOT.key,
      status: 'pending',
      requestHash: SLOT.requestHash,
    });
    assert.equal(calls[0]!.data.status, 'completed');
    assert.equal(
      calls[0]!.data.response,
      JSON.stringify({ code: ERR.OK, message: '', data: { id: 7, name: '正泰' } }),
    );
  });

  it('同一请求内只写一次（已置位后再调直接返回）', async () => {
    const { store, calls } = stubStore();
    await runWithIdempotency(SLOT, async () => {
      await completeIdempotency(store, { id: 1 });
      await completeIdempotency(store, { id: 1 });
    });
    assert.equal(calls.length, 1);
  });

  it('占位已被回收（count=0）→ 抛 DATA_CONFLICT，让业务事务跟着回滚', async () => {
    const { store } = stubStore(0);
    await assert.rejects(
      () =>
        runWithIdempotency(SLOT, () => completeIdempotency(store, { id: 1 })) as Promise<void>,
      (e: unknown) => e instanceof BizException && e.bizCode === ERR.SYSTEM.DATA_CONFLICT,
    );
  });
});
