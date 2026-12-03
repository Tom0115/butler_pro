import { ERR, PRODUCT_BATCH_DELETE_SKIP_REASON } from '@butler/api-contracts';
import type { ProductBatchDeleteSkipReason } from '@butler/api-contracts';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { exactQuantity, isZeroDecimal } from '@butler/money-kernel';
import { BizException } from '../../../common/exceptions/biz.exception.js';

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

type ProductInUseReason = Exclude<
  ProductBatchDeleteSkipReason,
  typeof PRODUCT_BATCH_DELETE_SKIP_REASON.MISSING
>;

interface ProductInUseFacts {
  stockQty: string | null;
  recordCount: number;
  refCount: number;
}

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
    { ...facts },
  );
}

export function toProductInUseFacts(
  qty: string | null,
  recordCount: number,
  refCount: number,
): ProductInUseFacts {
  return { stockQty: qty == null ? null : exactQuantity(qty), recordCount, refCount };
}

export async function assertProductNotInUse(
  tx: Prisma.TransactionClient,
  productId: bigint,
  qty: string | null,
  action: ProductMutationAction,
): Promise<void> {
  const refCount = (await findReferencedProductIds(tx, [productId])).get(productId) ?? 0;
  const recordCount = await tx.inventoryRecord.count({ where: { productId } });
  const facts = toProductInUseFacts(qty, recordCount, refCount);
  const reason = classifyProductInUse(facts);
  if (reason) throwProductInUse(reason, facts, action);
}
