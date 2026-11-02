// 商品写侧品牌引用锁：事务内读品牌时 FOR SHARE，与品牌改名/停用/删除/合并串行，防「读到启用→品牌停用→商品仍挂停用品牌」；品牌名走 brand.search_token，改名不再重算商品检索文本。禁改成 FOR KEY SHARE（不阻塞非键列 UPDATE，会放过并发停用），也不要删锁。
import { Prisma } from '../../../generated/prisma-client/client.js';

// 事务内可用的最小能力（便于单测注入桩）
export type BrandLockDb = { $queryRaw: Prisma.TransactionClient['$queryRaw'] };

export type BrandRefRow = { name: string; status: string };

// 纯构造：锁读品牌行（FOR SHARE + 显式列，避免 select * 随 schema 漂移）
export function brandRefQuery(brandId: bigint): Prisma.Sql {
  return Prisma.sql`
    SELECT name, status::text AS status FROM brands WHERE id = ${brandId} FOR SHARE
  `;
}

// 锁内读品牌行；不存在返回 null（调用方决定报什么码）
export async function lockBrandReference(
  db: BrandLockDb,
  brandId: bigint,
): Promise<BrandRefRow | null> {
  const rows = await db.$queryRaw<BrandRefRow[]>(brandRefQuery(brandId));
  return rows[0] ?? null;
}
