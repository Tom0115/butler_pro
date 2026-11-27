import {
  ERR,
  INVENTORY_BIZ_TYPES,
  PRODUCT_BATCH_DELETE_SKIP_REASON,
} from '@butler/api-contracts';
import type {
  PriceTarget,
  ProductBatchDeleteSkipReason,
  ProductDto,
  ProductStatus,
} from '@butler/api-contracts';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { dec, exactMoney, exactQuantity } from '@butler/money-kernel';
import type { CasDomain } from '../../../common/crud/cas.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import type { DbGuardMap } from '../../../common/prisma/guard-db.js';
import { normalizeForDup } from '../../../common/utils/name-dup.js';
import { buildSearchText, compactKey } from '../../../common/utils/search-text.js';
import { formatDateTime } from '../../../common/utils/date.js';
import { toDbId, toWireId, toWireIdOrNull } from '../../../common/utils/wire-id.js';
import { CATEGORY_NOT_FOUND_ON_WRITE } from '../dictionaries/reference-lock.js';

export const PRODUCT_NOT_FOUND = { code: ERR.PRODUCT.NOT_FOUND, message: '商品不存在或已被删除' };
export const PRODUCT_VERSION_CONFLICT = {
  code: ERR.PRODUCT.VERSION_CONFLICT,
  message: '该商品已被他人修改，请刷新后重试',
};

export const PRODUCT_CAS: CasDomain = {
  domain: 'product',
  notFound: PRODUCT_NOT_FOUND,
  conflict: PRODUCT_VERSION_CONFLICT,
};

export function productUniqueGuard(code: string): Pick<DbGuardMap, 'uniqueByField'> {
  return {
    uniqueByField: (target) => {
      if (target.includes('dup_key')) {
        return {
          code: ERR.PRODUCT.NAME_DUPLICATED,
          message: '商品已存在（名称+规格+品牌相同）；若属已停用的商品，请在商品管理中取消「隐藏停用商品」后启用',
          details: { uniqueField: 'dup_key' },
        };
      }
      if (target.includes('code')) {
        return {
          code: ERR.PRODUCT.CODE_EXISTS,
          message: `商品编码"${code}"已存在`,
          details: { uniqueField: 'code' },
        };
      }

      return {
        code: ERR.PRODUCT.CODE_EXISTS,
        message: '商品编码或「名称+规格+品牌」与已有商品冲突，请核对后再提交',
      };
    },
  };
}

export const PRODUCT_FK_GUARD = {
  fkByField: (field: string) => {
    if (field.includes('category')) {
      return CATEGORY_NOT_FOUND_ON_WRITE;
    }
    if (field.includes('brand')) {
      return { code: ERR.PRODUCT.BRAND_NOT_FOUND, message: '所选品牌不存在或已被删除，请重新选择' };
    }
    if (field.includes('unit')) {
      return { code: ERR.PRODUCT.UNIT_NOT_FOUND, message: '所选单位不存在或已被删除，请重新选择' };
    }
    return undefined;
  },
  fk: {
    code: ERR.PRODUCT.UNIT_NOT_FOUND,
    message: '所选单位/分类/品牌不存在或已被删除，请刷新后重试',
  },
} satisfies Pick<DbGuardMap, 'fk' | 'fkByField'>;

const DUP_SEPARATOR = '\u0001';

export function dupKeyOf(
  name: string,
  spec: string | null | undefined,
  brandId: string | number | bigint | null | undefined,
): string {
  return `${normalizeForDup(name)}${DUP_SEPARATOR}${normalizeForDup(spec ?? '')}${DUP_SEPARATOR}${brandId != null ? String(brandId) : ''}`;
}

export interface ProductEditableInput {
  code: string;
  name: string;
  aliases: string[];
  spec: string | null;
  categoryId: string | bigint | null;
  brandId: string | bigint | null;
  unitId: string | bigint;
  salePrice: string;
  minStock: string | null;
  maxStock: string | null;
  status: ProductStatus;
  remark: string | null;
}

export function canonicalAliases(aliases: readonly string[]): string[] {
  const unique = new Set<string>();
  aliases.forEach((alias) => {
    const trimmed = alias.trim();
    if (trimmed) unique.add(trimmed);
  });
  return [...unique].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

export function toProductData(dto: ProductEditableInput) {
  const aliases = canonicalAliases(dto.aliases);
  return {
    code: dto.code,
    name: dto.name,
    aliases: aliases.length ? aliases.join(',') : null,
    searchText: buildSearchText({
      name: dto.name,
      code: dto.code,
      spec: dto.spec,
      aliases,
    }),

    nameNorm: normalizeForDup(dto.name),
    specNorm: dto.spec ? compactKey(dto.spec) : null,
    dupKey: dupKeyOf(dto.name, dto.spec, dto.brandId),
    categoryId: dto.categoryId != null ? toDbId(dto.categoryId) : null,
    brandId: dto.brandId != null ? toDbId(dto.brandId) : null,
    spec: dto.spec,
    unitId: toDbId(dto.unitId),
    salePrice: exactMoney(dto.salePrice),
    minStock: dto.minStock != null ? exactQuantity(dto.minStock) : null,
    maxStock: dto.maxStock != null ? exactQuantity(dto.maxStock) : null,
    status: dto.status,
    remark: dto.remark,
  };
}

export function splitAliasColumn(raw: string | null | undefined): string[] {
  return raw ? raw.split(',').filter(Boolean) : [];
}

export function moneyEquals(a: unknown, b: unknown): boolean {
  const an = a == null ? null : String(a);
  const bn = b == null ? null : String(b);
  if (an === null || bn === null) return an === null && bn === null;
  return dec(an).equals(dec(bn));
}

export function canonicalSearchText(parts: {
  name: string;
  code: string;
  spec: string | null | undefined;
  aliases: readonly string[];
}): string {
  return buildSearchText({ ...parts, aliases: canonicalAliases(parts.aliases) });
}

export function purchasePriceInput(value: string | null | undefined): { purchasePrice?: string | null } {
  if (value === undefined) return {};
  return { purchasePrice: value != null ? exactMoney(value) : null };
}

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
    unitName: r.unitName ?? '',
    salePrice: exactMoney(r.salePrice),
    minStock: r.minStock != null ? exactQuantity(r.minStock) : null,
    maxStock: r.maxStock != null ? exactQuantity(r.maxStock) : null,
    status: r.status as ProductStatus,
    version: r.version,
    remark: r.remark,
    purchasePrice: r.purchasePrice != null ? exactMoney(r.purchasePrice) : null,
    qty: r.qty == null ? '0.00' : exactQuantity(r.qty),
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

function decimalText(v: Prisma.Decimal | string | null): string | null {
  return v == null ? null : dec(v.toString()).toString();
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
    minStock: decimalText(r.minStock),
    maxStock: decimalText(r.maxStock),
    salePrice: decimalText(r.salePrice),
    purchasePrice: decimalText(r.purchasePrice),
    status: r.status,
    remark: r.remark,
  };
}

export interface ProductDeleteLineRow {
  id: bigint;
  code: string;
  name: string;
  spec: string | null;
  unitId: bigint;
  salePrice: Prisma.Decimal | string;
  purchasePrice: Prisma.Decimal | string | null;
}

export function productDeleteLine(r: ProductDeleteLineRow) {
  return {
    id: toWireId(r.id),
    code: r.code,
    name: r.name,
    spec: r.spec,
    unitId: toWireId(r.unitId),
    salePrice: decimalText(r.salePrice),
    purchasePrice: decimalText(r.purchasePrice),
  };
}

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
    GROUP BY product_id
  `;
  for (const row of rows) {
    counts.set(row.productId, Number(row.count));
  }
  return counts;
}

export interface PriceChange {
  target: PriceTarget;
  from: string | null;
  to: string | null;
}

export async function recordPriceHistory(
  tx: Prisma.TransactionClient,
  productId: bigint,
  username: string | null,
  changes: PriceChange[],
): Promise<void> {
  const rows = changes
    .map((c) => ({
      target: c.target,
      from: c.from != null ? exactMoney(c.from) : null,
      to: c.to != null ? exactMoney(c.to) : null,
    }))
    .filter((c) => c.from !== c.to);
  if (!rows.length) return;
  await tx.productPriceHistory.createMany({
    data: rows.map((c) => ({
      productId,
      target: c.target,
      fromPrice: c.from,
      toPrice: c.to,
      username,
    })),
  });
}

type ProductInUseReason = Exclude<
  ProductBatchDeleteSkipReason,
  typeof PRODUCT_BATCH_DELETE_SKIP_REASON.MISSING
>;

interface ProductInUseFacts {
  qty: string | null;
  recordCount: number;
  refCount: number;
}

export function classifyProductInUse(facts: ProductInUseFacts): ProductInUseReason | null {
  if (facts.refCount > 0) return PRODUCT_BATCH_DELETE_SKIP_REASON.REFERENCED;
  if (facts.qty != null && !dec(facts.qty).isZero()) {
    return PRODUCT_BATCH_DELETE_SKIP_REASON.HAS_STOCK;
  }
  if (facts.recordCount > 0) return PRODUCT_BATCH_DELETE_SKIP_REASON.HAS_RECORDS;
  return null;
}

type ProductMutationAction = 'unit' | 'delete';

export function throwProductInUse(
  reason: ProductInUseReason,
  facts: ProductInUseFacts,
  action: ProductMutationAction,
): never {
  const { qty, recordCount, refCount } = facts;
  const details = { qty, recordCount, refCount };
  if (action === 'unit') {
    if (reason === PRODUCT_BATCH_DELETE_SKIP_REASON.REFERENCED) {
      throw new BizException(
        ERR.PRODUCT.IN_USE,
        `商品已被 ${refCount} 条单据明细引用，单位不可修改；请新建商品`,
        details,
      );
    }
    if (reason === PRODUCT_BATCH_DELETE_SKIP_REASON.HAS_STOCK) {
      throw new BizException(
        ERR.PRODUCT.HAS_STOCK,
        `商品仍有库存（${qty}）且有出入库流水，单位不可修改；请新建商品`,
        details,
      );
    }
    throw new BizException(
      ERR.PRODUCT.HAS_RECORDS,
      `商品已有 ${recordCount} 条出入库流水，单位不可修改；请新建商品`,
      details,
    );
  }
  if (reason === PRODUCT_BATCH_DELETE_SKIP_REASON.REFERENCED) {
    throw new BizException(
      ERR.PRODUCT.IN_USE,
      `商品已被 ${refCount} 条单据明细引用（销售/退货），不可删除；请改用「停用」`,
      details,
    );
  }
  if (reason === PRODUCT_BATCH_DELETE_SKIP_REASON.HAS_STOCK) {
    throw new BizException(
      ERR.PRODUCT.HAS_STOCK,
      `商品仍有库存（${qty}）且有出入库流水，不可删除；请改用「停用」`,
      details,
    );
  }
  throw new BizException(
    ERR.PRODUCT.HAS_RECORDS,
    `商品已有 ${recordCount} 条出入库流水，不可删除；请改用「停用」`,
    details,
  );
}

export async function assertProductNotInUse(
  tx: Prisma.TransactionClient,
  productId: bigint,
  qty: string | null,
  action: ProductMutationAction,
): Promise<void> {
  const refCount = (await findReferencedProductIds(tx, [productId])).get(productId) ?? 0;
  const recordCount = await tx.inventoryRecord.count({ where: { productId } });
  const facts: ProductInUseFacts = {
    qty: qty == null ? null : String(dec(qty)),
    recordCount,
    refCount,
  };
  const reason = classifyProductInUse(facts);
  if (reason) throwProductInUse(reason, facts, action);
}
