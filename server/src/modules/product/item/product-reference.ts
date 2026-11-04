import type { Prisma } from '../../../generated/prisma-client/client.js';

// 商品被业务单据引用的统一口径（唯一实现）：单删与批删共用，避免两条删除入口各查一套表。
// 覆盖四类明细：销售 / 进货 / 销售退货 / 盘点。库存与库存流水另有专门判定（库存剩余量与流水存在性），
// 不并入本函数——它们的文案是「仍有库存」/「已有流水」，比笼统的「已被引用」更可执行。
// 注意：DB 侧四张明细表的商品外键均为 RESTRICT（销售明细 2026-11-04 由 SET NULL 改回），
// 预检只负责给出可读原因与批量跳过明细；最终一致性由外键兜底（预检与删除之间的并发插入不会漏）。

export type ProductReferenceDb = Pick<
  Prisma.TransactionClient,
  'salesOrderItem' | 'purchaseItem' | 'saleReturnItem' | 'stocktakingItem'
>;

// productId → 引用它的单据明细行数（四类合计）；不在 Map 里 = 没被引用。
// 带计数不是装饰：被拒绝的人第一个问题就是「被多少张单占着」，档案域的批量删除早就是这个口径
//（api.md：被引用行的 reason 带引用数，用户不必再开「引用商品数」抽屉自己数）
export type ProductReferenceCounts = Map<bigint, number>;

// 返回 商品 id → 单据明细引用数（逐个 id 判空转自定义行不计入）
export async function findReferencedProductIds(
  db: ProductReferenceDb,
  ids: readonly bigint[],
): Promise<ProductReferenceCounts> {
  const counts: ProductReferenceCounts = new Map();
  if (ids.length === 0) return counts;

  const where = { productId: { in: [...ids] } };
  // groupBy 而不是 findMany({ distinct })（2026-11-04 实证，坑 172）：Prisma 的 distinct 是
  // 「全量取回 + 内存去重」——发出的 SQL 里没有 DISTINCT，还多取了 id 列。200 个商品的历史明细
  // 一次全进 Node 堆，行数随经营时间线性增长，大目录批删能先撞语句预算再谈内存；
  // groupBy 是一条 GROUP BY，顺手把引用数算出来。
  // 四表串行而非 Promise.all：删除是低频操作，串行只多三次本地往返，峰值连接数却从 4 降到 1
  //（DB_POOL_MAX 默认 10，单删预检原先 3 条并行 + 这里 4 条并行 = 一个请求占 7 条连接，两次并发删除就打满池）
  const salesRows = await db.salesOrderItem.groupBy({
    by: ['productId'],
    where,
    _count: { _all: true },
  });
  const purchaseRows = await db.purchaseItem.groupBy({
    by: ['productId'],
    where,
    _count: { _all: true },
  });
  const returnRows = await db.saleReturnItem.groupBy({
    by: ['productId'],
    where,
    _count: { _all: true },
  });
  const stocktakeRows = await db.stocktakingItem.groupBy({
    by: ['productId'],
    where,
    _count: { _all: true },
  });

  for (const rows of [salesRows, purchaseRows, returnRows, stocktakeRows]) {
    for (const row of rows) {
      if (row.productId == null) continue;
      counts.set(row.productId, (counts.get(row.productId) ?? 0) + row._count._all);
    }
  }
  return counts;
}
