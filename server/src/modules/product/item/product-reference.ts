import type { Prisma } from '../../../generated/prisma-client/client.js';







export type ProductReferenceDb = Pick<
  Prisma.TransactionClient,
  'salesOrderItem' | 'purchaseItem' | 'saleReturnItem' | 'stocktakingItem'
>;



export type ProductReferenceCounts = Map<bigint, number>;


export async function findReferencedProductIds(
  db: ProductReferenceDb,
  ids: readonly bigint[],
): Promise<ProductReferenceCounts> {
  const counts: ProductReferenceCounts = new Map();
  if (ids.length === 0) return counts;

  const where = { productId: { in: [...ids] } };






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
