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

// 返回给定商品 id 中「被至少一类单据明细引用」的集合（逐个 id 判空转自定义行不计入）
export async function findReferencedProductIds(
  db: ProductReferenceDb,
  ids: readonly bigint[],
): Promise<Set<bigint>> {
  const referenced = new Set<bigint>();
  if (ids.length === 0) return referenced;

  const where = { productId: { in: [...ids] } };
  const [sales, purchases, returns, stocktakes] = await Promise.all([
    db.salesOrderItem.findMany({ where, distinct: ['productId'], select: { productId: true } }),
    db.purchaseItem.findMany({ where, distinct: ['productId'], select: { productId: true } }),
    db.saleReturnItem.findMany({ where, distinct: ['productId'], select: { productId: true } }),
    db.stocktakingItem.findMany({ where, distinct: ['productId'], select: { productId: true } }),
  ]);

  for (const rows of [sales, purchases, returns, stocktakes]) {
    for (const row of rows) {
      if (row.productId != null) referenced.add(row.productId);
    }
  }
  return referenced;
}
