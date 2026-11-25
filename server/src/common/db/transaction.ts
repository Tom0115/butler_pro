import type { Prisma } from '../../generated/prisma-client/client.js';
import { isConcurrencyConflict } from '../prisma/prisma-codes.js';

export interface TransactionRunner {
  $transaction<R>(
    fn: (tx: Prisma.TransactionClient) => Promise<R>,
    options?: { maxWait?: number; timeout?: number },
  ): Promise<R>;
}

const DEFAULT_TX_OPTIONS = { maxWait: 2_000, timeout: 31_000 };
const MAX_ATTEMPTS = 3;
const BASE_DELAY_MS = 25;

export function withBusinessTx<T>(
  db: TransactionRunner,
  work: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  return runWithConcurrencyRetry(() =>
    db.$transaction(work, DEFAULT_TX_OPTIONS),
  );
}

export async function runWithConcurrencyRetry<T>(op: () => Promise<T>): Promise<T> {
  let attempt = 1;
  for (;;) {
    try {
      return await op();
    } catch (e) {
      if (attempt >= MAX_ATTEMPTS || !isConcurrencyConflict(e)) throw e;
      const delay = BASE_DELAY_MS * 2 ** (attempt - 1) + Math.floor(Math.random() * BASE_DELAY_MS);
      attempt += 1;
      await new Promise<void>((resolve) => setTimeout(resolve, delay));
    }
  }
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
