import { ERR, INVENTORY_BIZ_TYPES } from '@butler/api-contracts';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { throwVersionConflict } from '../../../common/crud/cas.js';
import type { InventoryService } from '../../inventory/stock/inventory.service.js';
import type { ProductDeleteRow, ProductDetailRow } from './product-shared.js';

export type ProductDetailDb = Pick<Prisma.TransactionClient, 'product'>;

export const PRODUCT_DETAIL_INCLUDE = {
  category: { select: { name: true } },
  brand: { select: { name: true } },
  unit: { select: { name: true } },
  inventory: { select: { qty: true } },

  inventoryRecords: {
    where: { bizType: INVENTORY_BIZ_TYPES.INIT },
    orderBy: { id: 'asc' },
    take: 1,
    select: { changeQty: true },
  },
} as const satisfies Prisma.ProductInclude;

export async function loadProductDetailRow(
  db: ProductDetailDb,
  id: bigint,
): Promise<ProductDetailRow> {
  const base = await db.product.findUnique({
    where: { id },
    include: { category: { select: { name: true } }, brand: { select: { name: true } } },
  });
  if (!base) {
    throw new BizException(ERR.PRODUCT.NOT_FOUND, '商品不存在或已被删除');
  }
  const stockRow = await db.product.findUnique({
    where: { id },
    include: { unit: { select: { name: true } }, inventory: { select: { qty: true } } },
  });
  const initRow = await db.product.findUnique({
    where: { id },
    include: {
      inventoryRecords: {
        where: { bizType: INVENTORY_BIZ_TYPES.INIT },
        orderBy: { id: 'asc' },
        take: 1,
        select: { changeQty: true },
      },
    },
  });
  if (!stockRow || !initRow) {
    throw new BizException(ERR.PRODUCT.NOT_FOUND, '商品不存在或已被删除');
  }
  return {
    ...base,
    unit: stockRow.unit,
    inventory: stockRow.inventory,
    inventoryRecords: initRow.inventoryRecords,
  } as ProductDetailRow;
}

export type ProductDeleteTx = Prisma.TransactionClient;

export interface ProductDeleteOutcome {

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
): Promise<ProductDeleteOutcome> {

  const targets = [...new Set(ids)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  if (targets.length === 0) return { rows: [], vanished: [], purged: 0, deleted: 0 };

  await inventory.lockStockRows(tx, targets);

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
    FOR NO KEY UPDATE
  `;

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

export type ProductReferenceDb = Pick<
  Prisma.TransactionClient,
  'salesOrderItem' | 'purchaseItem' | 'saleReturnItem'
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

  for (const rows of [salesRows, purchaseRows, returnRows]) {
    for (const row of rows) {
      if (row.productId == null) continue;
      counts.set(row.productId, (counts.get(row.productId) ?? 0) + row._count._all);
    }
  }
  return counts;
}
