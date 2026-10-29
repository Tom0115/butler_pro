// 商品写侧的品牌引用锁（方案 A 后修订，2026-10-29）：品牌名不在 products.search_text 里
// （见 item/product-data.ts 的 buildSearchText），检索走 brand.search_token，所以本锁与
// “改名重算商品检索文本”无关。它的职责是：商品建档/换绑/导入在事务内读取品牌时，与品牌
// 停用/删除/合并串行，避免“读到启用 → 品牌停用提交 → 商品仍挂到停用品牌”。
//
// 商品侧拿 FOR SHARE：品牌 UPDATE（改名/改状态，见 master-data-brand.service.ts 的 version
// CAS）与 DELETE 都要等它提交；brandMerge 也用它保护目标品牌。
// 不要改成 FOR KEY SHARE（不阻塞非键列 UPDATE，会放过并发停用），也不要删锁。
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
