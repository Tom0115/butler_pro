import type { Prisma } from '../../generated/prisma-client/client.js';
import { currentBudgetMs } from '../middleware/request-deadline.js';



















export const STATEMENT_TIMEOUT_CAP_MS = 30_000;


export async function applyStatementBudget(
  tx: Prisma.TransactionClient,
): Promise<number | null> {
  const left = currentBudgetMs();


  if (left == null || left >= STATEMENT_TIMEOUT_CAP_MS) return null;
  const ms = Math.max(1, Math.min(Math.floor(left), STATEMENT_TIMEOUT_CAP_MS));
  await tx.$executeRaw`SELECT set_config('statement_timeout', ${String(ms)}, true)`;
  return ms;
}










const DEFAULT_TX_TIMEOUT_MS = 5_000;
const TX_MAX_WAIT_MS = 2_000;

export function businessTxOptions(): { maxWait: number; timeout: number } {
  const left = currentBudgetMs();
  if (left == null) return { maxWait: TX_MAX_WAIT_MS, timeout: DEFAULT_TX_TIMEOUT_MS };
  const timeout = Math.max(
    1_000,
    Math.min(Math.floor(left), STATEMENT_TIMEOUT_CAP_MS) + 1_000,
  );
  return { maxWait: Math.min(TX_MAX_WAIT_MS, timeout), timeout };
}


export interface TransactionRunner {
  $transaction<R>(
    fn: (tx: Prisma.TransactionClient) => Promise<R>,
    options?: { maxWait?: number; timeout?: number },
  ): Promise<R>;
}






export async function withStatementBudget<T>(
  db: TransactionRunner,
  work: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  const left = currentBudgetMs();



  if (left == null || left >= STATEMENT_TIMEOUT_CAP_MS) {
    return work(db as unknown as Prisma.TransactionClient);
  }
  const budget = Math.max(1, Math.floor(left));
  return db.$transaction(
    async (tx) => {
      await applyStatementBudget(tx);
      return work(tx);
    },
    { maxWait: Math.max(budget, 500), timeout: budget + 1_000 },
  );
}
