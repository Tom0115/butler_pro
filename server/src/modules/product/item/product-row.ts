import { INVENTORY_BIZ_TYPES } from '@butler/api-contracts';
import type { ProductDto, ProductStatus } from '@butler/api-contracts';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { exactMoney, exactQuantity } from '@butler/money-kernel';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { formatDateTime } from '../../../common/utils/date.js';
import { toWireId, toWireIdOrNull } from '../../../common/utils/wire-id.js';
import { PRODUCT_NOT_FOUND } from './product-guard.js';
import { splitAliasColumn } from './product-write.js';

export interface ProductRow {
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
  unitName: string;
  salePrice: string;
  minStock: string | null;
  maxStock: string | null;
  status: string;
  version: number;
  remark: string | null;
  purchasePrice: string | null;
  createdAt: Date;
  stockQty: string | null;
  initialQty?: string | null;
}

export function toProductDto(r: ProductRow): ProductDto {
  return {
    id: toWireId(r.id),
    code: r.code,
    name: r.name,
    aliases: splitAliasColumn(r.aliases),
    categoryId: toWireIdOrNull(r.categoryId),
    categoryName: r.categoryName ?? null,
    brandId: toWireIdOrNull(r.brandId),
    brandName: r.brandName ?? null,
    spec: r.spec,
    unitId: toWireId(r.unitId),
    unitName: r.unitName,
    salePrice: exactMoney(r.salePrice),
    minStock: r.minStock != null ? exactQuantity(r.minStock) : null,
    maxStock: r.maxStock != null ? exactQuantity(r.maxStock) : null,
    status: r.status as ProductStatus,
    version: r.version,
    remark: r.remark,
    purchasePrice: r.purchasePrice != null ? exactMoney(r.purchasePrice) : null,
    stockQty: r.stockQty == null ? '0.00' : exactQuantity(r.stockQty),
    initialQty:
      r.initialQty === undefined ? undefined : r.initialQty == null ? '0.00' : exactQuantity(r.initialQty),
    createdAt: formatDateTime(r.createdAt),
  };
}

export interface ProductAuditRow {
  code: string;
  name: string;
  spec: string | null;
  aliases: string | null;
  categoryId: bigint | null;
  brandId: bigint | null;
  unitId: bigint;
  minStock: Prisma.Decimal | string | null;
  maxStock: Prisma.Decimal | string | null;
  salePrice: Prisma.Decimal | string;
  purchasePrice: Prisma.Decimal | string | null;
  status: string;
  remark: string | null;
}

export type ProductLockedRow = ProductAuditRow & { id: bigint; version: number };

function quantityText(v: Prisma.Decimal | string | null): string | null {
  return v == null ? null : exactQuantity(v);
}

function moneyText(v: Prisma.Decimal | string | null): string | null {
  return v == null ? null : exactMoney(v);
}

export function productAuditSnapshot(r: ProductAuditRow) {
  return {
    code: r.code,
    name: r.name,
    spec: r.spec,
    aliases: r.aliases,
    categoryId: toWireIdOrNull(r.categoryId),
    brandId: toWireIdOrNull(r.brandId),
    unitId: toWireId(r.unitId),
    minStock: quantityText(r.minStock),
    maxStock: quantityText(r.maxStock),
    salePrice: moneyText(r.salePrice),
    purchasePrice: moneyText(r.purchasePrice),
    status: r.status,
    remark: r.remark,
  };
}

const AUDIT_COLUMN_SQL = [
  'code',
  'name',
  'spec',
  'aliases',
  'category_id AS "categoryId"',
  'brand_id AS "brandId"',
  'unit_id AS "unitId"',
  'min_stock::text AS "minStock"',
  'max_stock::text AS "maxStock"',
  'sale_price::text AS "salePrice"',
  'purchase_price::text AS "purchasePrice"',
  'status::text AS "status"',
  'remark',
] as const;

export function productAuditColumns(alias?: string): Prisma.Sql {
  const prefix = alias ? `${alias}.` : '';
  return Prisma.raw(AUDIT_COLUMN_SQL.map((c) => prefix + c).join(', '));
}

type ProductDetailDb = Pick<Prisma.TransactionClient, '$queryRaw'>;

export async function loadProductDetailRow(
  db: ProductDetailDb,
  id: bigint,
): Promise<ProductRow> {
  const rows = await db.$queryRaw<ProductRow[]>`
    SELECT p.id, ${productAuditColumns('p')},
           p.version, p.created_at AS "createdAt",
           c.name AS "categoryName",
           b.name AS "brandName",
           u.name AS "unitName",
           i.qty::text AS "stockQty",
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
