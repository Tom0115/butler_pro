import type { IdempotencyCompleteStore } from '../idempotency/idempotency.complete.js';
import { completeIdempotency } from '../idempotency/idempotency.complete.js';

export type { IdempotencyCompleteStore };
export { completeIdempotency };




export async function finishWrite<T>(store: IdempotencyCompleteStore, value: T): Promise<T> {
  await completeIdempotency(store, value);
  return value;
}
