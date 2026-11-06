import { AsyncLocalStorage } from 'node:async_hooks';
import { ERR } from '@butler/api-contracts';
import { BizException } from '../exceptions/biz.exception.js';
import type { IdempotencySlot } from './idempotency.guard.js';

// 幂等回填的请求上下文：ALS 让「业务事务内的 complete」拿得到 (scope, key, requestHash)，
// 而拦截器不必把这三个值穿过调用栈（service 签名不变，九段第 9 段也不用多收一个参数）
interface IdempotencyCompleteContext extends IdempotencySlot {
  completed: boolean;
}

// 回填所需的最小依赖面：PrismaService 与事务客户端都满足（便于单测注入桩，不绑定具体类型）
export interface IdempotencyCompleteStore {
  idempotencyKey: {
    updateMany(args: {
      where: { scope: string; key: string; status: string; requestHash: string };
      data: { status: string; response: string };
    }): Promise<{ count: number }>;
  };
}

const storage = new AsyncLocalStorage<IdempotencyCompleteContext>();

// 必须在**订阅时**进入上下文：Observable 是惰性的，只在 intercept 里 run 只覆盖到「创建流」，
// 回调执行时上下文已经丢了；而 `defer(() => run(...))` 同样不行——defer 先调工厂拿流、工厂返回后
// `run` 就退出了，rxjs 随后才 subscribe。所以拦截器用 `new Observable(sub => run(slot, () => handle().subscribe(sub)))`
export function runWithIdempotency<T>(slot: IdempotencySlot, fn: () => T): T {
  return storage.run({ ...slot, completed: false }, fn);
}

export function currentIdempotency(): IdempotencyCompleteContext | undefined {
  return storage.getStore();
}

// 探针专用：在「无幂等上下文」下执行业务，用来模拟「尚未接事务内回填」的端点——
// 它的 completed 只能等拦截器在响应阶段写。生产写路径禁止走这里（回填必须与业务同事务）。
export function runWithoutIdempotency<T>(fn: () => T): T {
  return storage.exit(fn);
}

// 在**业务事务内**回填 completed：与业务写同生共死，才能消掉「已提交、回填没写、租约到期重跑」的双写窗口。
// 条件写只覆盖自己那份 pending 占位（指纹一致）：行若已被租约回收给别的请求，count=0 直接抛错让事务回滚——
// 此时那笔业务可能已经写完，宁可整笔回滚重来，也不能让两份响应写进同一行（一个键一个响应）。
// 无上下文（单测直调 service、未挂 @Idempotent 的端点）是 no-op，不是错误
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
