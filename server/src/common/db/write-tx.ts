import type { Prisma } from '../../generated/prisma-client/client.js';
import { isConcurrencyConflict } from '../prisma/prisma-codes.js';
import { translateDbError, type TxErrorMap } from '../prisma/translate-db-error.js';
import { DB_STATEMENT_TIMEOUT_MS } from '../prisma/db-session-guards.js';

export interface TransactionRunner {
  $transaction<R>(
    fn: (tx: Prisma.TransactionClient) => Promise<R>,
    options?: { maxWait?: number; timeout?: number },
  ): Promise<R>;
}

const TX_TIMEOUT_HEADROOM_MS = 1_000;
const TX_OPTIONS = {
  maxWait: 2_000,
  timeout: DB_STATEMENT_TIMEOUT_MS + TX_TIMEOUT_HEADROOM_MS,
};
const MAX_ATTEMPTS = 3;
const BASE_DELAY_MS = 25;

export type WriteTxOptions = TxErrorMap & { context: string };

export async function withWriteTx<T>(
  db: TransactionRunner,
  opts: WriteTxOptions,
  work: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    try {
      return await db.$transaction(work, TX_OPTIONS);
    } catch (e) {
      if (attempt < MAX_ATTEMPTS && isConcurrencyConflict(e)) {
        await delay(backoffMs(attempt));
        continue;
      }
      lastError = e;
      break;
    }
  }
  throw translateDbError(lastError, opts, opts.context, 'tx');
}

export async function runInSavepoint<T>(
  tx: Prisma.TransactionClient,
  name: string,
  fn: () => Promise<T>,
): Promise<T> {
  if (!/^[A-Za-z0-9_]+$/.test(name)) {
    throw new Error(`非法 savepoint 名: ${JSON.stringify(name)}`);
  }
  const sp = `sp_${name}`;
  await tx.$executeRawUnsafe(`SAVEPOINT ${sp}`);
  try {
    const value = await fn();
    await tx.$executeRawUnsafe(`RELEASE SAVEPOINT ${sp}`);
    return value;
  } catch (e) {
    await tx.$executeRawUnsafe(`ROLLBACK TO SAVEPOINT ${sp}`);
    throw e;
  }
}

function backoffMs(attempt: number): number {
  return BASE_DELAY_MS * 2 ** (attempt - 1) + Math.floor(Math.random() * BASE_DELAY_MS);
}

function delay(ms: number): Promise<void> {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}
