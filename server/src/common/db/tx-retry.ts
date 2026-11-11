import { isConcurrencyConflict } from '../prisma/prisma-codes.js';
import { metrics } from '../metrics/metrics.js';

const MAX_ATTEMPTS = 3;
const BASE_DELAY_MS = 25;

export async function runWithConcurrencyRetry<T>(op: () => Promise<T>): Promise<T> {
  let attempt = 1;
  for (;;) {
    try {
      return await op();
    } catch (e) {
      if (attempt >= MAX_ATTEMPTS || !isConcurrencyConflict(e)) throw e;
      metrics.inc('deadlock_retry_total');
      const delay = BASE_DELAY_MS * 2 ** (attempt - 1) + Math.floor(Math.random() * BASE_DELAY_MS);
      attempt += 1;
      await new Promise<void>((resolve) => setTimeout(resolve, delay));
    }
  }
}
