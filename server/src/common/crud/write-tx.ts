import type { Prisma } from '../../generated/prisma-client/client.js';
import {
  applyStatementBudget,
  businessTxOptions,
  type TransactionRunner,
} from '../db/statement-budget.js';
import { guardDb, type DbGuardMap } from '../prisma/guard-db.js';
import { runWithConcurrencyRetry } from '../db/tx-retry.js';

export type WriteTxOptions = DbGuardMap & {
  context: string;
  txOptions?: { maxWait: number; timeout: number };
};

export async function withWriteTx<T>(
  db: TransactionRunner,
  opts: WriteTxOptions,
  work: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  return guardDb(
    () =>
      runWithConcurrencyRetry(() =>
        db.$transaction(async (tx) => {
          await applyStatementBudget(tx);
          return work(tx);
        }, opts.txOptions ?? businessTxOptions()),
      ),
    opts,
  );
}
