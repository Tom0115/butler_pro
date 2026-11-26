import { INVENTORY_BIZ_TYPES } from '@butler/api-contracts';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import type { ProductRow } from './product-shared.js';
import { PRODUCT_NOT_FOUND } from './product-reference.js';

type ProductDetailDb = Pick<Prisma.TransactionClient, '$queryRaw'>;

export async function loadProductDetailRow(
  db: ProductDetailDb,
  id: bigint,
): Promise<ProductRow> {
  const rows = await db.$queryRaw<ProductRow[]>`
    SELECT p.id, p.code, p.name, p.aliases,
           p.category_id AS "categoryId", c.name AS "categoryName",
           p.brand_id AS "brandId", b.name AS "brandName",
           p.spec, p.unit_id AS "unitId", u.name AS "unitName",
           p.sale_price::text AS "salePrice",
           p.min_stock::text AS "minStock",
           p.max_stock::text AS "maxStock",
           p.status::text AS "status",
           p.version, p.remark,
           p.purchase_price::text AS "purchasePrice",
           p.created_at AS "createdAt",
           i.qty::text AS "qty",
           rec.change_qty::text AS "initialQty"
    FROM products p
    LEFT JOIN categories c ON c.id = p.category_id
    LEFT JOIN brands b ON b.id = p.brand_id
    LEFT JOIN units u ON u.id = p.unit_id
    LEFT JOIN inventories i ON i.product_id = p.id
    LEFT JOIN LATERAL (
      SELECT change_qty FROM inventory_records
      WHERE product_id = p.id AND biz_type = ${INVENTORY_BIZ_TYPES.INIT}
      ORDER BY id ASC
      LIMIT 1
    ) rec ON TRUE
    WHERE p.id = ${id}
  `;
  const row = rows[0];
  if (!row) {
    throw new BizException(PRODUCT_NOT_FOUND.code, PRODUCT_NOT_FOUND.message);
  }
  return row;
}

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
    WHERE product_id IS NOT NULL
    GROUP BY product_id
  `;
  for (const row of rows) {
    counts.set(row.productId, Number(row.count));
  }
  return counts;
}
