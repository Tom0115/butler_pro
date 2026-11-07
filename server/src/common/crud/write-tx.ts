import type { Prisma } from '../../generated/prisma-client/client.js';
import {
  applyStatementBudget,
  businessTxOptions,
  type TransactionRunner,
} from '../db/statement-budget.js';
import { guardDb, type DbGuardMap } from '../prisma/guard-db.js';










export type WriteTxOptions = DbGuardMap & { context: string };

export interface WriteTxConfig {

  txOptions?: { maxWait: number; timeout: number };
}

export async function withWriteTx<T>(
  db: TransactionRunner,
  on: WriteTxOptions,
  work: (tx: Prisma.TransactionClient) => Promise<T>,
  config?: WriteTxConfig,
): Promise<T> {
  return guardDb(
    () =>
      db.$transaction(async (tx) => {
        await applyStatementBudget(tx);
        return work(tx);
      }, config?.txOptions ?? businessTxOptions()),
    on,
  );
}
