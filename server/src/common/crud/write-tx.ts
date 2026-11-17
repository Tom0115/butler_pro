import type { Prisma } from '../../generated/prisma-client/client.js';
import { type TransactionRunner } from '../db/statement-budget.js';
import { withBusinessTx } from '../db/business-tx.js';
import { guardDb, type DbGuardMap } from '../prisma/guard-db.js';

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
    () => withBusinessTx(db, work, opts.txOptions),
    opts,
  );
}