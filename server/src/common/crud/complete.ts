import type { IdempotencyCompleteStore } from '../idempotency/idempotency.complete.js';
import { completeIdempotency } from '../idempotency/idempotency.complete.js';

export type { IdempotencyCompleteStore };
export { completeIdempotency };

// 九段第 9 段：在业务事务内回填幂等响应，并在同一句里把响应体返回。
// 「await 一句 + return 一句」在每个写方法里重复一次没有信息量，合成 finishWrite 后
// 「回填与返回同源」这件事在调用点就看得见（回填的值必须是 return 出去的那一份）。
export async function finishWrite<T>(store: IdempotencyCompleteStore, value: T): Promise<T> {
  await completeIdempotency(store, value);
  return value;
}
