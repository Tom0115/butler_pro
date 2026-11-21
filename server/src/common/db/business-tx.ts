import type { Prisma } from '../../generated/prisma-client/client.js';
import { runWithConcurrencyRetry } from './tx-retry.js';

export interface TransactionRunner {
  $transaction<R>(
    fn: (tx: Prisma.TransactionClient) => Promise<R>,
    options?: { maxWait?: number; timeout?: number },
  ): Promise<R>;
}

const DEFAULT_TX_OPTIONS = { maxWait: 2_000, timeout: 31_000 };

export function withBusinessTx<T>(
  db: TransactionRunner,
  work: (tx: Prisma.TransactionClient) => Promise<T>,
  txOptions?: { maxWait: number; timeout: number },
): Promise<T> {
  return runWithConcurrencyRetry(() =>
    db.$transaction(work, txOptions ?? DEFAULT_TX_OPTIONS),
  );
}
