import { Prisma } from '../../../generated/prisma-client/client.js';
import { compareDbId } from '../../../common/utils/wire-id.js';

export type ProductLockTx = Pick<Prisma.TransactionClient, '$queryRaw'>;

export async function lockProductsForEdit(
  tx: ProductLockTx,
  ids: Iterable<bigint>,
): Promise<void> {
  const unique = [...new Set(ids)].sort(compareDbId);
  if (unique.length === 0) return;
  await tx.$queryRaw`
    SELECT id FROM products WHERE id IN (${Prisma.join(unique)}) ORDER BY id FOR NO KEY UPDATE
  `;
}

export async function lockProductForEdit(
  tx: ProductLockTx,
  id: bigint,
): Promise<
  { id: bigint; name: string; spec: string | null; code: string; brandName: string | null } | null
> {
  const rows = await tx.$queryRaw<
    Array<{ id: bigint; name: string; spec: string | null; code: string; brandName: string | null }>
  >`
    SELECT p.id, p.name, p.spec, p.code, b.name AS "brandName"
    FROM products p
    LEFT JOIN brands b ON b.id = p.brand_id
    WHERE p.id = ${id}
    FOR NO KEY UPDATE OF p
  `;
  return rows[0] ?? null;
}
