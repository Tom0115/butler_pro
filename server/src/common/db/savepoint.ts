import type { Prisma } from '../../generated/prisma-client/client.js';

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
