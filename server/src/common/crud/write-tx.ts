import type { Prisma } from '../../generated/prisma-client/client.js';
import { type TransactionRunner, withBusinessTx } from '../db/transaction.js';
import { guardDb, type DbGuardMap } from '../prisma/guard-db.js';

export type WriteTxOptions = DbGuardMap & {
  context: string;
};

export async function withWriteTx<T>(
  db: TransactionRunner,
  opts: WriteTxOptions,
  work: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  return guardDb(
    () => withBusinessTx(db, work),
    opts,
  );
}