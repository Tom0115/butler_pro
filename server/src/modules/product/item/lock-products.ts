import { Prisma } from '../../../generated/prisma-client/client.js';

export async function lockProductsForEdit(
  tx: Prisma.TransactionClient,
  ids: Iterable<bigint>,
): Promise<void> {
  const unique = [...new Set(ids)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  if (unique.length === 0) return;
  await tx.$queryRaw`SELECT id FROM products WHERE id IN (${Prisma.join(unique)}) ORDER BY id FOR NO KEY UPDATE`;
}

export async function lockProductForEdit(
  tx: Prisma.TransactionClient,
  id: bigint,
): Promise<{ id: bigint; name: string } | null> {
  const rows = await tx.$queryRaw<Array<{ id: bigint; name: string }>>`
    SELECT id, name FROM products WHERE id = ${id} FOR NO KEY UPDATE
  `;
  return rows[0] ?? null;
}
