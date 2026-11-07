import { AsyncLocalStorage } from 'node:async_hooks';
import { ERR } from '@butler/api-contracts';
import { BizException } from '../exceptions/biz.exception.js';
import type { IdempotencySlot } from './idempotency.guard.js';



interface IdempotencyCompleteContext extends IdempotencySlot {
  completed: boolean;
}


export interface IdempotencyCompleteStore {
  idempotencyKey: {
    updateMany(args: {
      where: { scope: string; key: string; status: string; requestHash: string };
      data: { status: string; response: string };
    }): Promise<{ count: number }>;
  };
}

const storage = new AsyncLocalStorage<IdempotencyCompleteContext>();




export function runWithIdempotency<T>(slot: IdempotencySlot, fn: () => T): T {
  return storage.run({ ...slot, completed: false }, fn);
}

export function currentIdempotency(): IdempotencyCompleteContext | undefined {
  return storage.getStore();
}



export function runWithoutIdempotency<T>(fn: () => T): T {
  return storage.exit(fn);
}





export async function completeIdempotency(
  store: IdempotencyCompleteStore,
  data: unknown,
): Promise<void> {
  const ctx = storage.getStore();
  if (!ctx || ctx.completed) return;
  const payload = { code: ERR.OK, message: '', data };
  const { count } = await store.idempotencyKey.updateMany({
    where: {
      scope: ctx.scope,
      key: ctx.key,
      status: 'pending',
      requestHash: ctx.requestHash,
    },
    data: { status: 'completed', response: JSON.stringify(payload) },
  });
  if (count === 0) {
    throw new BizException(
      ERR.SYSTEM.DATA_CONFLICT,
      '这次提交已被系统回收（等待超时），本次改动已撤销，请重新提交',
    );
  }
  ctx.completed = true;
}
