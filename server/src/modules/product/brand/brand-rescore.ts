// 品牌改名后的商品搜索文本重算（2026-10-26）：品牌名是 products.search_text 的成分（5.4），
// 改名必须把全部引用商品的 search_text 一起刷成新名，否则商品列表按新名搜不到、按旧名还能搜到。
//
// 原实现是 Promise.all(products.map(p => tx.product.updateMany(...)))——交互式事务是单连接，
// Promise.all 拿不到并行，只是把 N 条 UPDATE 串行发 N 次往返；品牌被几百个商品引用时，
// Prisma 交互事务默认 5s 超时（P2028）会先炸。改为一条 `UPDATE ... FROM (VALUES ...)`：
// 一次往返、一次行锁批次，与引用商品数无关。
//
// searchText 的构造仍复用 buildSearchText（与建档/编辑/导入同一份实现，不在这里复刻规则）。
import { Prisma } from '../../../generated/prisma-client/client.js';

// 单条批量更新语句；rows 为空返回 null（调用方跳过执行，避免发一条空 VALUES）
export function productSearchTextUpdate(
  rows: ReadonlyArray<{ id: bigint; searchText: string }>,
): Prisma.Sql | null {
  if (rows.length === 0) return null;
  // 坑㊸：PG 的 VALUES 列别名不接受类型标注，cast 只能写在每行元组内
  const values = Prisma.join(
    rows.map((r) => Prisma.sql`(${r.id}::bigint, ${r.searchText}::text)`),
  );
  return Prisma.sql`
    UPDATE products AS p SET search_text = v.search_text
    FROM (VALUES ${values}) AS v(id, search_text)
    WHERE p.id = v.id
  `;
}
