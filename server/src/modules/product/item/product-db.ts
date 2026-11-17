import { ERR, INVENTORY_BIZ_TYPES } from '@butler/api-contracts';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { throwVersionConflict } from '../../../common/crud/cas.js';
import type { InventoryService } from '../../inventory/stock/inventory.service.js';
import type { ProductDeleteRow, ProductDetailRow } from './product-shared.js';

type ProductDetailDb = Pick<Prisma.TransactionClient, '$queryRaw'>;

type ProductDetailSqlRow = {
  id: bigint;
  code: string;
  name: string;
  aliases: string | null;
  categoryId: bigint | null;
  categoryName: string | null;
  brandId: bigint | null;
  brandName: string | null;
  spec: string | null;
  unitId: bigint;
  unitName: string | null;
  salePrice: string;
  minStock: string | null;
  maxStock: string | null;
  status: string;
  version: number;
  remark: string | null;
  purchasePrice: string | null;
  createdAt: Date;
  qty: string | null;
  initialQty: string | null;
};

export async function loadProductDetailRow(
  db: ProductDetailDb,
  id: bigint,
): Promise<ProductDetailRow> {
  const rows = await db.$queryRaw<ProductDetailSqlRow[]>`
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
      WHERE product_id = p.id AND biz_type = ${INVENTORY_BIZ_TYPES.INIT}::"InventoryBizType"
      ORDER BY id ASC
      LIMIT 1
    ) rec ON TRUE
    WHERE p.id = ${id}
  `;
  const row = rows[0];
  if (!row) {
    throw new BizException(ERR.PRODUCT.NOT_FOUND, '商品不存在或已被删除');
  }
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    aliases: row.aliases,
    categoryId: row.categoryId,
    category: row.categoryName == null ? null : { name: row.categoryName },
    brandId: row.brandId,
    brand: row.brandName == null ? null : { name: row.brandName },
    spec: row.spec,
    unitId: row.unitId,
    unit: { name: row.unitName ?? '' },
    salePrice: row.salePrice,
    minStock: row.minStock,
    maxStock: row.maxStock,
    status: row.status,
    version: row.version,
    remark: row.remark,
    purchasePrice: row.purchasePrice,
    createdAt: row.createdAt,
    inventory: row.qty == null ? null : { qty: row.qty },
    inventoryRecords: row.initialQty == null ? [] : [{ changeQty: row.initialQty }],
  } as unknown as ProductDetailRow;
}

type ProductDeleteTx = Prisma.TransactionClient;

interface ProductDeleteOutcome {

  rows: ProductDeleteRow[];

  vanished: bigint[];

  purged: number;

  deleted: number;
}

interface LockedProductRow {
  id: bigint;
  version: number;
  code: string;
  name: string;
  spec: string | null;
  aliases: string | null;
  categoryId: bigint | null;
  brandId: bigint | null;
  unitId: bigint;
  minStock: string | null;
  maxStock: string | null;
  salePrice: string;
  purchasePrice: string | null;
  status: string;
  remark: string | null;
}

export async function deleteProductsCore(
  tx: ProductDeleteTx,
  inventory: Pick<InventoryService, 'lockStockRows' | 'purgeZeroStock'>,
  ids: readonly bigint[],
  expectVersion?: { id: bigint; version: number },
  assertEligible?: (
    rows: readonly ProductDeleteRow[],
    stockQty: ReadonlyMap<string, string>,
  ) => Promise<void>,
): Promise<ProductDeleteOutcome> {

  const targets = [...new Set(ids)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  if (targets.length === 0) return { rows: [], vanished: [], purged: 0, deleted: 0 };

  const idList = Prisma.join(targets.map((id) => Prisma.sql`${id}::bigint`));
  const locked = await tx.$queryRaw<LockedProductRow[]>`
    SELECT id, version, code, name, spec, aliases,
           category_id AS "categoryId",
           brand_id AS "brandId",
           unit_id AS "unitId",
           min_stock::text AS "minStock",
           max_stock::text AS "maxStock",
           sale_price::text AS "salePrice",
           purchase_price::text AS "purchasePrice",
           status::text AS "status",
           remark
    FROM products
    WHERE id IN (${idList})
    ORDER BY id
    FOR UPDATE
  `;

  const stockQty = await inventory.lockStockRows(tx, targets);

  const alive = new Set(locked.map((r) => r.id.toString()));
  const vanished = targets.filter((id) => !alive.has(id.toString()));
  const rows = locked.map(toDeleteRow);

  if (expectVersion) {
    const hit = locked.find((r) => r.id === expectVersion.id);
    if (hit && hit.version !== expectVersion.version) {
      throwVersionConflict({
        domain: 'product',
        code: ERR.PRODUCT.VERSION_CONFLICT,
        message: '该商品已被他人修改，请刷新后重试',
        currentVersion: hit.version,
        expectedVersion: expectVersion.version,
      });
    }
  }

  if (rows.length === 0) return { rows, vanished, purged: 0, deleted: 0 };

  if (assertEligible) await assertEligible(rows, stockQty);

  const targetIds = locked.map((r) => r.id);

  const purged = await inventory.purgeZeroStock(tx, targetIds);

  const result = await tx.product.deleteMany({ where: { id: { in: targetIds } } });
  return { rows, vanished, purged, deleted: result.count };
}

function toDeleteRow(r: LockedProductRow): ProductDeleteRow {
  return {
    id: r.id,
    code: r.code,
    name: r.name,
    spec: r.spec,
    aliases: r.aliases,
    categoryId: r.categoryId,
    brandId: r.brandId,
    unitId: r.unitId,
    minStock: decOrNull(r.minStock),
    maxStock: decOrNull(r.maxStock),
    salePrice: decOf(r.salePrice),
    purchasePrice: decOrNull(r.purchasePrice),
    status: r.status,
    remark: r.remark,
  };
}

function decOf(v: string): Prisma.Decimal {
  return new Prisma.Decimal(v);
}

function decOrNull(v: string | null): Prisma.Decimal | null {
  return v == null ? null : new Prisma.Decimal(v);
}

type ProductReferenceDb = Pick<
  Prisma.TransactionClient,
  'salesOrderItem' | 'purchaseItem' | 'saleReturnItem'
>;

type ProductReferenceCounts = Map<bigint, number>;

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

  for (const rows of [salesRows, purchaseRows, returnRows]) {
    for (const row of rows) {
      if (row.productId == null) continue;
      counts.set(row.productId, (counts.get(row.productId) ?? 0) + row._count._all);
    }
  }
  return counts;
}
