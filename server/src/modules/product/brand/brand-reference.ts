// 商品写侧的品牌引用（2026-10-26，P0-A）：品牌名是 products.search_text 的成分（5.4），
// 所以"读品牌名 → 写商品"必须与品牌改名（FOR UPDATE 锁 brand 行，见 master-data-brand.service.ts）
// 互斥。原实现是在商品事务外 findUnique 读名，事务内直接落库——读到旧名之后、商品提交之前
// 若有改名提交，那次改名只重算"改名瞬间已存在"的商品，本商品被漏掉，searchText 永久冻结旧名
// （改名不幂等，不会自愈）。
//
// 解法：在商品事务内 `SELECT ... FOR SHARE` 读品牌行。FOR SHARE 与改名的 FOR UPDATE 冲突，
// 两条路径因此串行：
// - 商品先拿到共享锁 → 改名等它提交 → 改名重算时能看到这条商品
// - 改名先拿到排他锁 → 商品等它提交 → 商品读到的是新名
// 两种交错都不留窗口；单行同一顺序加锁，无死锁面。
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
