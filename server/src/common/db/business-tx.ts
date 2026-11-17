import type { Prisma } from '../../generated/prisma-client/client.js';
import { applyStatementBudget, businessTxOptions, type TransactionRunner } from './statement-budget.js';
import { runWithConcurrencyRetry } from './tx-retry.js';

export function withBusinessTx<T>(
  db: TransactionRunner,
  work: (tx: Prisma.TransactionClient) => Promise<T>,
  txOptions?: { maxWait: number; timeout: number },
): Promise<T> {
  return runWithConcurrencyRetry(() =>
    db.$transaction(async (tx) => {
      await applyStatementBudget(tx);
      return work(tx);
    }, txOptions ?? businessTxOptions()),
  );
}