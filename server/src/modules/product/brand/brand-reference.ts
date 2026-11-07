
import { Prisma } from '../../../generated/prisma-client/client.js';


export type BrandLockDb = { $queryRaw: Prisma.TransactionClient['$queryRaw'] };

export type BrandRefRow = { name: string; status: string };


export function brandRefQuery(brandId: bigint): Prisma.Sql {
  return Prisma.sql`
    SELECT name, status::text AS status FROM brands WHERE id = ${brandId} FOR SHARE
  `;
}


export async function lockBrandReference(
  db: BrandLockDb,
  brandId: bigint,
): Promise<BrandRefRow | null> {
  const rows = await db.$queryRaw<BrandRefRow[]>(brandRefQuery(brandId));
  return rows[0] ?? null;
}
