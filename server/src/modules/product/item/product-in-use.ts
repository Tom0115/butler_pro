import { ERR, PRODUCT_BATCH_DELETE_SKIP_REASON } from '@butler/api-contracts';
import type { ProductBatchDeleteSkipReason } from '@butler/api-contracts';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { exactQuantityNullable, isZeroDecimal } from '@butler/money-kernel';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { productAuditColumns, type ProductLockedRow } from './product-audit.js';

type ProductReferenceDb = Pick<Prisma.TransactionClient, '$queryRaw'>;

type ProductReferenceCounts = Map<bigint, number>;

export async function findReferencedProductIds(
  db: ProductReferenceDb,
  ids: readonly bigint[],
): Promise<ProductReferenceCounts> {
  const counts: ProductReferenceCounts = new Map();
  if (ids.length === 0) return counts;

  const idList = Prisma.join(ids.map((id) => Prisma.sql`${id}::bigint`));
  const rows = await db.$queryRaw<Array<{ productId: bigint; count: bigint | number }>>`
    SELECT product_id AS "productId", COUNT(*)::bigint AS count
    FROM (
      SELECT product_id FROM sales_order_items WHERE product_id IN (${idList})
      UNION ALL
      SELECT product_id FROM sale_return_items WHERE product_id IN (${idList})
    ) referenced
    GROUP BY product_id
  `;
  for (const row of rows) {
    counts.set(row.productId, Number(row.count));
  }
  return counts;
}

export interface ProductInUseFacts {
  stockQty: string | null;
  recordCount: number;
  refCount: number;
}

export interface ProductUsageFacts extends ProductInUseFacts {
  row: ProductLockedRow;
}

export async function loadProductUsageFacts(
  tx: Prisma.TransactionClient,
  ids: readonly bigint[],
): Promise<Map<bigint, ProductUsageFacts>> {
  const factsById = new Map<bigint, ProductUsageFacts>();
  const unique = [...new Set(ids)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  if (unique.length === 0) return factsById;

  const idList = Prisma.join(unique.map((id) => Prisma.sql`${id}::bigint`));
  const locked = await tx.$queryRaw<ProductLockedRow[]>`
    SELECT id, version, ${productAuditColumns()}
    FROM products
    WHERE id IN (${idList})
    ORDER BY id
    FOR UPDATE
  `;
  const aliveIds = locked.map((row) => row.id);

  const stockQty = new Map<string, string>();
  const recordCount = new Map<string, number>();
  const refCounts = new Map<bigint, number>();
  if (aliveIds.length > 0) {
    const stockIdList = Prisma.join(aliveIds.map((id) => Prisma.sql`${id}::bigint`));
    const stockRows = await tx.$queryRaw<Array<{ product_id: bigint; qty: string }>>`
      SELECT product_id, qty::text AS qty FROM inventories
      WHERE product_id IN (${stockIdList})
      ORDER BY product_id
      FOR UPDATE
    `;
    for (const row of stockRows) stockQty.set(String(row.product_id), row.qty);

    const recorded = await tx.inventoryRecord.groupBy({
      by: ['productId'],
      where: { productId: { in: aliveIds } },
      _count: { _all: true },
    });
    for (const row of recorded) recordCount.set(row.productId.toString(), row._count._all);

    for (const [id, count] of await findReferencedProductIds(tx, aliveIds)) {
      refCounts.set(id, count);
    }
  }

  for (const row of locked) {
    const key = String(row.id);
    factsById.set(row.id, {
      row,
      stockQty: exactQuantityNullable(stockQty.get(key) ?? null),
      recordCount: recordCount.get(key) ?? 0,
      refCount: refCounts.get(row.id) ?? 0,
    });
  }
  return factsById;
}

type ProductInUseReason = Exclude<
  ProductBatchDeleteSkipReason,
  typeof PRODUCT_BATCH_DELETE_SKIP_REASON.MISSING
>;

export function classifyProductInUse(facts: ProductInUseFacts): ProductInUseReason | null {
  if (facts.refCount > 0) return PRODUCT_BATCH_DELETE_SKIP_REASON.REFERENCED;
  if (facts.stockQty != null && !isZeroDecimal(facts.stockQty)) {
    return PRODUCT_BATCH_DELETE_SKIP_REASON.HAS_STOCK;
  }
  if (facts.recordCount > 0) return PRODUCT_BATCH_DELETE_SKIP_REASON.HAS_RECORDS;
  return null;
}

type ProductMutationAction = 'unit' | 'delete';

const PRODUCT_IN_USE_CODE = {
  [PRODUCT_BATCH_DELETE_SKIP_REASON.REFERENCED]: ERR.PRODUCT.IN_USE,
  [PRODUCT_BATCH_DELETE_SKIP_REASON.HAS_STOCK]: ERR.PRODUCT.HAS_STOCK,
  [PRODUCT_BATCH_DELETE_SKIP_REASON.HAS_RECORDS]: ERR.PRODUCT.HAS_RECORDS,
};

const PRODUCT_IN_USE_TAIL = {
  unit: '，单位不可修改；请新建商品',
  delete: '，不可删除；请改用「停用」',
} satisfies Record<ProductMutationAction, string>;

export function productInUseFactText(
  reason: ProductInUseReason,
  facts: ProductInUseFacts,
): string {
  if (reason === PRODUCT_BATCH_DELETE_SKIP_REASON.REFERENCED) {
    return `已被 ${facts.refCount} 条单据明细引用（销售/退货）`;
  }
  if (reason === PRODUCT_BATCH_DELETE_SKIP_REASON.HAS_STOCK) {
    return `仍有库存（${facts.stockQty}）且有出入库流水`;
  }
  return `已有 ${facts.recordCount} 条出入库流水`;
}

export function throwProductInUse(
  reason: ProductInUseReason,
  facts: ProductInUseFacts,
  action: ProductMutationAction,
): never {
  throw new BizException(
    PRODUCT_IN_USE_CODE[reason],
    `商品${productInUseFactText(reason, facts)}${PRODUCT_IN_USE_TAIL[action]}`,
    {
      stockQty: facts.stockQty,
      recordCount: facts.recordCount,
      refCount: facts.refCount,
    },
  );
}

export function assertProductNotInUse(
  facts: ProductUsageFacts,
  action: ProductMutationAction,
): void {
  const reason = classifyProductInUse(facts);
  if (reason) throwProductInUse(reason, facts, action);
}
