import {
  AUTO_CODE_PREFIX,
  AUTO_CODE_RESERVED_MESSAGE,
  AUTO_CODE_WATERMARK_PATTERN,
  BATCH_SKIP_REASON,
  ERR,
  INVENTORY_BIZ_TYPES,
  LOG_ACTIONS,
  LOG_MODULES,
  PRICE_TARGET,
  PRODUCT_BATCH_DELETE_SKIP_REASON,
  PRODUCT_PRICE_HISTORY_LIMIT,
  PRODUCT_STATUS,
  PRODUCT_STATUS_NAMES,
  PRODUCT_STOCK_FILTER,
  codeIssue,
  isReservedAutoCode,
} from '@butler/api-contracts';
import type {
  PriceTarget,
  ProductBatchCategoryDto,
  ProductBatchCategoryResult,
  ProductBatchDeleteResult,
  ProductBatchDeleteSkipReason,
  ProductBatchIdsDto,
  ProductBatchStatusDto,
  ProductBatchStatusResult,
  ProductCreateDto,
  ProductDeleteDto,
  ProductDto,
  ProductListQuery,
  ProductPriceRefsQuery,
  ProductPriceRefsResult,
  ProductStatus,
  ProductSuggestItemDto,
  ProductSuggestQuery,
  ProductSuggestResult,
  ProductUpdateDto,
  ProductUpdatePriceDto,
} from '@butler/api-contracts';
import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { dec, exactMoney, exactQuantity } from '@butler/money-kernel';
import { PrismaService } from '../../prisma/prisma.service.js';
import { InventoryService } from '../../inventory/stock/inventory.service.js';
import { OperationLogService } from '../../system/operation-log.service.js';
import type { AuthUser } from '../../auth/auth.decorators.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { guardDb, type DbGuardMap } from '../../../common/prisma/guard-db.js';
import { withWriteTx } from '../../../common/crud/write-tx.js';
import {
  assertCasVersion,
  requireCasRow,
  throwVersionConflict,
  type CasDomain,
} from '../../../common/crud/cas.js';
import { runBatchStatus } from '../../../common/crud/batch-status.js';
import { normalizeForDup } from '../../../common/utils/name-dup.js';
import { buildSearchText, compactKey } from '../../../common/utils/search-text.js';
import { formatDateTime } from '../../../common/utils/date.js';
import { toDbId, toWireId, toWireIdOrNull } from '../../../common/utils/wire-id.js';
import { logger } from '../../../common/logger/logger.js';
import {
  CATEGORY_NOT_FOUND_ON_WRITE,
  assertUnitExists,
  lockBrandRow,
  lockCategoryRow,
  lockUnitRow,
} from '../dictionaries/reference-lock.js';
import {
  loadCategorySubtreeIds,
  type CategoryEdgeSource,
} from '../dictionaries/category-subtree.js';
import {
  buildProductSearchOrder,
  buildProductSearchPlan,
  buildProductSearchWhere,
  type ProductSearchPlan,
} from './product-search.js';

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

const COUNTER_SCOPE = 'product';
const AUTO_CODE_SEQ_START = 1000;

type CodeDb = Pick<Prisma.TransactionClient, '$executeRaw' | '$queryRaw'>;
type CodeQueryDb = Pick<CodeDb, '$queryRaw'>;

export type ProductCodeOrigin = 'auto' | 'manual';

export function assertCodeShape(code: string, opts: { origin?: ProductCodeOrigin } = {}): void {
  const issue = codeIssue(code);
  if (issue) throw new BizException(ERR.PRODUCT.CODE_INVALID, `编码"${code}"${issue}`);
  if (opts.origin !== 'auto' && isReservedAutoCode(code)) {
    throw new BizException(
      ERR.PRODUCT.CODE_INVALID,
      `编码"${code}"是系统自动编码保留段（P+数字），请换一个`,
    );
  }
}

export async function nextAutoCode(db: CodeQueryDb): Promise<string> {
  const rows = await db.$queryRaw<Array<{ seq: bigint }>>`
    INSERT INTO "product_code_counters" ("scope", "seq") VALUES (${COUNTER_SCOPE}, ${AUTO_CODE_SEQ_START + 1})
    ON CONFLICT ("scope") DO UPDATE SET "seq" = "product_code_counters"."seq" + 1
    RETURNING "seq"
  `;
  const seq = rows[0]?.seq;
  if (seq == null) {

    throw new Error(`商品编码计数器未返回序号（scope=${COUNTER_SCOPE}）`);
  }
  return `${AUTO_CODE_PREFIX}${String(seq)}`;
}

export async function resyncAutoCodeCounter(db: CodeDb): Promise<void> {
  await db.$executeRaw`
    INSERT INTO "product_code_counters" ("scope", "seq")
    SELECT ${COUNTER_SCOPE}, COALESCE(MAX(substring("code" from 2)::bigint), ${AUTO_CODE_SEQ_START})
      FROM "products"
     WHERE "code" ~* ${AUTO_CODE_WATERMARK_PATTERN}
    ON CONFLICT ("scope") DO UPDATE
       SET "seq" = GREATEST("product_code_counters"."seq", EXCLUDED."seq")
  `;
}

export async function reserveAutoCodes(db: CodeDb, count: number): Promise<string[]> {
  if (count <= 0) return [];
  await resyncAutoCodeCounter(db);
  const rows = await db.$queryRaw<Array<{ seq: bigint }>>`
    INSERT INTO "product_code_counters" ("scope", "seq")
    VALUES (${COUNTER_SCOPE}, ${AUTO_CODE_SEQ_START + count})
    ON CONFLICT ("scope") DO UPDATE
       SET "seq" = "product_code_counters"."seq" + ${count}
    RETURNING "seq"
  `;
  const end = rows[0]?.seq;
  if (end == null) {
    throw new Error(`商品编码计数器未返回序号（scope=${COUNTER_SCOPE}）`);
  }
  const endSeq = BigInt(end);
  const codes: string[] = [];
  for (let offset = count - 1; offset >= 0; offset -= 1) {
    codes.push(`${AUTO_CODE_PREFIX}${String(endSeq - BigInt(offset))}`);
  }
  return codes;
}

export function isAutoCodeConflict(e: unknown): boolean {
  if (!(e instanceof BizException) || e.bizCode !== ERR.PRODUCT.CODE_EXISTS) return false;
  const field = (e.bizDetails as { uniqueField?: string } | undefined)?.uniqueField;
  if (field === 'code') return true;
  if (field == null) {
    logger.warn('自动编码：唯一冲突未带 uniqueField（约束名未识别），按非编码冲突处理、不重试');
  }
  return false;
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

type ProductDeleteBlock = Exclude<
  ProductBatchDeleteSkipReason,
  typeof PRODUCT_BATCH_DELETE_SKIP_REASON.MISSING
>;

interface ProductDeleteFacts {
  hasStock: boolean;
  recordCount: number;
  refCount: number;
}

export function classifyProductDeleteBlock(facts: ProductDeleteFacts): ProductDeleteBlock | null {
  if (facts.refCount > 0) return PRODUCT_BATCH_DELETE_SKIP_REASON.REFERENCED;
  if (facts.hasStock) return PRODUCT_BATCH_DELETE_SKIP_REASON.HAS_STOCK;
  if (facts.recordCount > 0) return PRODUCT_BATCH_DELETE_SKIP_REASON.HAS_RECORDS;
  return null;
}

type ProductBlockReason = 'unit' | 'delete';

interface ProductBlockFacts {
  qty: string | null;
  recordCount: number;
  refCount: number;
}

export function assertProductNotBlocked(
  block: ProductDeleteBlock | null,
  facts: ProductBlockFacts,
  reason: ProductBlockReason,
): void {
  if (block === null) return;
  const { qty, recordCount, refCount } = facts;
  const details = { qty, recordCount, refCount };
  if (reason === 'unit') {
    if (block === PRODUCT_BATCH_DELETE_SKIP_REASON.REFERENCED) {
      throw new BizException(
        ERR.PRODUCT.IN_USE,
        `商品已被 ${refCount} 条单据明细引用（含未完成的销售、退货单），单位不可修改；请先处理相关单据，或新建商品`,
        details,
      );
    }
    if (block === PRODUCT_BATCH_DELETE_SKIP_REASON.HAS_STOCK) {
      throw new BizException(
        ERR.PRODUCT.HAS_STOCK,
        `商品仍有库存（${qty}），单位不可修改；请先将库存调整清零，或新建商品`,
        details,
      );
    }
    throw new BizException(
      ERR.PRODUCT.HAS_RECORDS,
      `商品无库存但有 ${recordCount} 条出入库流水，单位不可修改；请新建商品`,
      details,
    );
  }
  if (block === PRODUCT_BATCH_DELETE_SKIP_REASON.REFERENCED) {
    throw new BizException(
      ERR.PRODUCT.IN_USE,
      `商品已被 ${refCount} 条单据明细引用（销售/退货），不可删除；可停用`,
      details,
    );
  }
  if (block === PRODUCT_BATCH_DELETE_SKIP_REASON.HAS_STOCK) {
    throw new BizException(
      ERR.PRODUCT.HAS_STOCK,
      `商品仍有库存（${qty ?? '0'}），不可删除；请先将库存调整清零；清零后若仍有历史流水，请改用「停用」`,
      details,
    );
  }
  throw new BizException(
    ERR.PRODUCT.HAS_RECORDS,
    `商品无库存但有 ${recordCount} 条出入库流水，不可删除；如需停售请改用「停用」`,
    details,
  );
}

export async function assertProductNotBlockedByDb(
  tx: Prisma.TransactionClient,
  productId: bigint,
  qty: string | null,
  reason: 'unit' | 'delete',
): Promise<void> {
  const refCount = (await findReferencedProductIds(tx, [productId])).get(productId) ?? 0;
  const recordCount = await tx.inventoryRecord.count({ where: { productId } });
  const hasStock = qty != null && !dec(qty).isZero();
  const block = classifyProductDeleteBlock({ hasStock, recordCount, refCount });
  assertProductNotBlocked(
    block,
    { qty: qty == null ? null : String(dec(qty)), recordCount, refCount },
    reason,
  );
}

export interface ProductUpdateBefore {
  code: string;
  name: string;
  salePrice: Prisma.Decimal;
  purchasePrice: Prisma.Decimal | null;
  status: ProductStatus;
  unitId: bigint;
  brandId: bigint | null;
  spec: string | null;
  aliases: string | null;
  categoryId: bigint | null;
  minStock: Prisma.Decimal | null;
  maxStock: Prisma.Decimal | null;
  remark: string | null;
  searchText: string;
  dupKey: string;
  nameNorm: string | null;
  specNorm: string | null;
}

type ProductWriteData = ReturnType<typeof toProductData> & { purchasePrice?: string | null };

interface ProductUpdatePatch {
  input: ProductEditableInput;
  data: Record<string, unknown>;
  changed: string[];
  dupKey: string;
}

export function idEquals(a: unknown, b: unknown): boolean {
  if (a == null || b == null) return a == null && b == null;
  if (typeof a === 'number' || typeof b === 'number') return a === b;
  return toDbId(a as string | bigint) === toDbId(b as string | bigint);
}

function mergeProductInput(
  before: ProductUpdateBefore,
  dto: ProductUpdateDto,
): ProductEditableInput {
  return {
    code: dto.code !== undefined ? dto.code : before.code,
    name: dto.name !== undefined ? dto.name : before.name,
    aliases: dto.aliases !== undefined ? dto.aliases : splitAliasColumn(before.aliases),
    spec: dto.spec !== undefined ? dto.spec : before.spec,
    categoryId:
      dto.categoryId !== undefined
        ? dto.categoryId == null
          ? null
          : toDbId(dto.categoryId)
        : before.categoryId,
    brandId:
      dto.brandId !== undefined
        ? dto.brandId == null
          ? null
          : toDbId(dto.brandId)
        : before.brandId,
    unitId: dto.unitId !== undefined ? toDbId(dto.unitId) : before.unitId,
    salePrice: dto.salePrice !== undefined ? dto.salePrice : before.salePrice.toString(),
    minStock:
      dto.minStock !== undefined
        ? dto.minStock
        : before.minStock != null
          ? before.minStock.toString()
          : null,
    maxStock:
      dto.maxStock !== undefined
        ? dto.maxStock
        : before.maxStock != null
          ? before.maxStock.toString()
          : null,
    status: dto.status !== undefined ? dto.status : before.status,
    remark: dto.remark !== undefined ? dto.remark : before.remark,
  };
}

const TEXT_KEYS = ['code', 'name', 'spec', 'status', 'remark'] as const;
const ID_KEYS = ['categoryId', 'brandId', 'unitId'] as const;
const DECIMAL_KEYS = ['salePrice', 'minStock', 'maxStock'] as const;
const DERIVED_KEYS = ['searchText', 'dupKey', 'nameNorm', 'specNorm'] as const;

function collectProductChanges(
  write: ProductWriteData,
  before: ProductUpdateBefore,
): { data: Record<string, unknown>; changed: string[] } {
  const data: Record<string, unknown> = {};
  const changed: string[] = [];
  const w = write as unknown as Record<string, unknown>;
  const b = before as unknown as Record<string, unknown>;
  const keep = (key: string, equal: boolean) => {
    if (!equal) {
      data[key] = w[key];
      changed.push(key);
    }
  };
  for (const key of TEXT_KEYS) keep(key, w[key] === b[key]);
  keep(
    'aliases',
    canonicalAliases(splitAliasColumn(w.aliases as string | null)).join('\u0001') ===
      canonicalAliases(splitAliasColumn(b.aliases as string | null)).join('\u0001'),
  );
  for (const key of ID_KEYS) keep(key, w[key] === b[key]);
  for (const key of DECIMAL_KEYS) keep(key, moneyEquals(w[key], b[key]));
  if ('purchasePrice' in w) keep('purchasePrice', moneyEquals(w.purchasePrice, before.purchasePrice));
  for (const key of DERIVED_KEYS) {
    if (key === 'searchText') {
      const beforeAliases = splitAliasColumn(before.aliases);
      const beforeAsStored = buildSearchText({
        name: before.name,
        code: before.code,
        spec: before.spec,
        aliases: beforeAliases,
      });
      const expected =
        before.searchText === beforeAsStored
          ? canonicalSearchText({
              name: before.name,
              code: before.code,
              spec: before.spec,
              aliases: beforeAliases,
            })
          : before.searchText;
      if (w.searchText !== expected) {
        data.searchText = w.searchText;
        changed.push('searchText');
      }
      continue;
    }
    if (w[key] !== b[key]) {
      data[key] = w[key];
      changed.push(key);
    }
  }
  return { data, changed };
}

export function buildProductUpdatePatch(
  before: ProductUpdateBefore,
  dto: ProductUpdateDto,
): ProductUpdatePatch {
  const input = mergeProductInput(before, dto);
  const write: ProductWriteData = {
    ...toProductData(input),
    ...purchasePriceInput(dto.purchasePrice),
  };
  const { data, changed } = collectProductChanges(write, before);
  return { input, data, changed, dupKey: write.dupKey };
}

export interface InsertProductSource {
  name: string;
  aliases?: string[];
  spec?: string | null;
  categoryId?: string | bigint | null;
  brandId?: string | bigint | null;
  unitId: string | bigint;
  salePrice: string;
  purchasePrice?: string | null;
  minStock?: string | null;
  maxStock?: string | null;
  status?: ProductStatus;
  remark?: string | null;
  initialQty?: string | null;
  creatorId: bigint;
}

interface InsertProductOptions {
  code: string;
  origin: ProductCodeOrigin;
}

interface InsertProductResult {
  id: bigint;
  code: string;
}

@Injectable()
export class ProductInsertService {
  constructor(private readonly inventory: InventoryService) {}

  async insert(
    tx: Prisma.TransactionClient,
    source: InsertProductSource,
    opts: InsertProductOptions,
    operator: AuthUser,
  ): Promise<InsertProductResult> {
    const editable: ProductEditableInput = {
      ...source,
      code: opts.code,
      aliases: source.aliases ?? [],
      spec: source.spec ?? null,
      categoryId: source.categoryId ?? null,
      brandId: source.brandId ?? null,
      minStock: source.minStock ?? null,
      maxStock: source.maxStock ?? null,
      status: source.status ?? PRODUCT_STATUS.ENABLED,
      remark: source.remark ?? null,
    };

    assertCodeShape(editable.code, { origin: opts.origin });

    const initialQty = source.initialQty == null ? null : dec(source.initialQty);
    if (initialQty?.isNegative()) {
      throw new BizException(ERR.VALIDATION.FAILED, '期初库存不能为负');
    }

    if (editable.categoryId != null) await lockCategoryRow(tx, editable.categoryId);
    if (editable.brandId != null) await lockBrandRow(tx, editable.brandId);
    await lockUnitRow(tx, editable.unitId);

    const data = {
      ...toProductData(editable),
      ...purchasePriceInput(source.purchasePrice),
      creatorId: source.creatorId,
    };

    const created = await guardDb(
      () =>
        tx.product.create({
          data,
          select: { id: true, code: true },
        }),
      { ...productUniqueGuard(editable.code), ...PRODUCT_FK_GUARD },
    );

    if (initialQty?.gt(0)) {
      await this.inventory.initStock(tx, {
        productId: created.id,
        qty: initialQty.toString(),
        operatorId: operator.id,
      });
    }

    await recordPriceHistory(tx, created.id, operator.username, [
      { target: PRICE_TARGET.SALE, from: null, to: editable.salePrice },
      { target: PRICE_TARGET.PURCHASE, from: null, to: data.purchasePrice ?? null },
    ]);

    return created;
  }
}

@Injectable()
export class ProductCreateService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly opLog: OperationLogService,
    private readonly inserter: ProductInsertService,
  ) {}

  async create(dto: ProductCreateDto, operator: AuthUser): Promise<ProductDto> {
    if (dto.code != null) return this.createWithCode(dto, dto.code, 'manual', operator);

    const firstCode = await nextAutoCode(this.prisma);
    try {
      return await this.createWithCode(dto, firstCode, 'auto', operator);
    } catch (e) {
      if (!isAutoCodeConflict(e)) throw e;
      await resyncAutoCodeCounter(this.prisma);
      return this.createWithCode(dto, await nextAutoCode(this.prisma), 'auto', operator);
    }
  }

  private async createWithCode(
    dto: ProductCreateDto,
    code: string,
    origin: ProductCodeOrigin,
    operator: AuthUser,
  ): Promise<ProductDto> {
    return withWriteTx(
      this.prisma,
      {
        ...PRODUCT_FK_GUARD,
        context: 'productCreate',
      },
      async (tx) => {
        const created = await this.inserter.insert(
          tx,
          { ...dto, creatorId: operator.id },
          { code, origin },
          operator,
        );
        const detail = await loadProductDetailRow(tx, created.id);
        await this.opLog.log(
          {
            userId: operator.id,
            username: operator.username,
            module: LOG_MODULES.PRODUCT,
            action: LOG_ACTIONS.PRODUCT_CREATE,
            targetId: detail.id,
            targetDesc: `商品 ${detail.name}（${detail.code}）`,
            detail: {
              ...(dto.initialQty != null ? { initialQty: exactQuantity(dto.initialQty) } : {}),
              ...(origin === 'auto' ? { codeAutoAssigned: true } : {}),
              snapshot: productAuditSnapshot(detail),
            },
          },
          { tx },
        );
        return toProductDto(detail);
      },
    );
  }
}

const PRODUCT_DERIVED_COLUMNS = new Set<string>([
  'searchText',
  'dupKey',
  'nameNorm',
  'specNorm',
]);

type UpdateContext = {
  before: ProductUpdateBefore;
  input: ProductEditableInput;
  data: Record<string, unknown>;
  changed: string[];
  unitChanged: boolean;
};

@Injectable()
export class ProductUpdateService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryService,
    private readonly opLog: OperationLogService,
  ) {}

  async update(dto: ProductUpdateDto, operator: AuthUser): Promise<ProductDto> {
    return withWriteTx(
      this.prisma,
      {
        ...productUniqueGuard(dto.code ?? ''),
        ...PRODUCT_FK_GUARD,
        context: 'productUpdate',
      },
      async (tx) => {
        const ctx = await this.loadUpdateContext(tx, dto);
        if (ctx.changed.length === 0) {
          return toProductDto(await loadProductDetailRow(tx, toDbId(dto.id)));
        }
        await this.lockUpdateTargets(tx, dto, ctx);
        await this.assertUnitChangeAllowed(tx, dto, ctx);
        return this.persistUpdate(tx, dto, ctx, operator);
      },
    );
  }

  private async loadUpdateContext(
    tx: Prisma.TransactionClient,
    dto: ProductUpdateDto,
  ): Promise<UpdateContext> {
    const before = await tx.product.findUnique({
      where: { id: toDbId(dto.id) },
      select: {
        code: true,
        name: true,
        salePrice: true,
        purchasePrice: true,
        status: true,
        unitId: true,
        brandId: true,
        spec: true,
        aliases: true,
        categoryId: true,
        minStock: true,
        maxStock: true,
        remark: true,
        searchText: true,
        dupKey: true,
        nameNorm: true,
        specNorm: true,
        version: true,
      },
    });
    if (!before) {
      throw new BizException(PRODUCT_NOT_FOUND.code, PRODUCT_NOT_FOUND.message);
    }
    assertCasVersion(before, PRODUCT_CAS, dto.version);

    if (dto.code !== undefined && dto.code !== before.code && isReservedAutoCode(dto.code)) {
      throw new BizException(ERR.VALIDATION.FAILED, AUTO_CODE_RESERVED_MESSAGE);
    }

    const { input, data, changed } = buildProductUpdatePatch(before, dto);
    const unitChanged = dto.unitId !== undefined && !idEquals(dto.unitId, before.unitId);

    if (dto.unitId !== undefined) {
      await assertUnitExists(tx, dto.unitId, !unitChanged);
    }
    if (
      input.minStock != null &&
      input.maxStock != null &&
      dec(input.minStock).gt(dec(input.maxStock))
    ) {
      throw new BizException(ERR.VALIDATION.FAILED, '库存下限不能大于上限');
    }

    return { before, input, data, changed, unitChanged };
  }

  private async lockUpdateTargets(
    tx: Prisma.TransactionClient,
    dto: ProductUpdateDto,
    ctx: UpdateContext,
  ): Promise<void> {
    const categoryChanged =
      dto.categoryId !== undefined && !idEquals(dto.categoryId, ctx.before.categoryId);
    if (categoryChanged && dto.categoryId != null) {
      await lockCategoryRow(tx, dto.categoryId);
    }

    const brandChanged = dto.brandId !== undefined && !idEquals(dto.brandId, ctx.before.brandId);
    if (brandChanged && ctx.input.brandId != null) {
      await lockBrandRow(tx, ctx.input.brandId, false);
    }
    if (ctx.unitChanged) {
      await lockUnitRow(tx, ctx.input.unitId);
    }
  }

  private async assertUnitChangeAllowed(
    tx: Prisma.TransactionClient,
    dto: ProductUpdateDto,
    ctx: UpdateContext,
  ): Promise<void> {
    if (!ctx.unitChanged) return;
    const lockedRow = await tx.$queryRaw<Array<{ id: bigint }>>`
      SELECT id FROM products WHERE id = ${toDbId(dto.id)} FOR UPDATE
    `;
    if (lockedRow.length === 0) {
      throw new BizException(PRODUCT_NOT_FOUND.code, PRODUCT_NOT_FOUND.message);
    }
    const { qty } = await this.inventory.lockStockRow(tx, toDbId(dto.id), { ensure: false });
    await assertProductNotBlockedByDb(tx, toDbId(dto.id), qty, 'unit');
  }

  private async persistUpdate(
    tx: Prisma.TransactionClient,
    dto: ProductUpdateDto,
    ctx: UpdateContext,
    operator: AuthUser,
  ): Promise<ProductDto> {
    const rows = await tx.product.updateManyAndReturn({
      where: { id: toDbId(dto.id), version: dto.version },
      data: { ...ctx.data, version: { increment: 1 } },
    });

    const updated = await requireCasRow(
      rows[0] ?? null,
      () =>
        tx.product.findUnique({
          where: { id: toDbId(dto.id) },
          select: { version: true },
        }),
      PRODUCT_CAS,
      dto.version,
    );

    const priceChanges: PriceChange[] = [];
    if (dto.salePrice !== undefined && 'salePrice' in ctx.data) {
      priceChanges.push({
        target: PRICE_TARGET.SALE,
        from: ctx.before.salePrice.toString(),
        to: dto.salePrice,
      });
    }
    if ('purchasePrice' in ctx.data) {
      let purchaseFromBefore: string | null = null;
      if (ctx.before.purchasePrice != null) purchaseFromBefore = ctx.before.purchasePrice.toString();
      priceChanges.push({
        target: PRICE_TARGET.PURCHASE,
        from: purchaseFromBefore,
        to: dto.purchasePrice ?? null,
      });
    }
    if (priceChanges.length > 0) {
      await recordPriceHistory(tx, updated.id, operator.username, priceChanges);
    }

    const detailRow = await loadProductDetailRow(tx, updated.id);
    await this.opLog.log(
      {
        userId: operator.id,
        username: operator.username,
        module: LOG_MODULES.PRODUCT,
        action: LOG_ACTIONS.PRODUCT_UPDATE,
        targetId: updated.id,
        targetDesc: `商品 ${updated.name}（${updated.code}）`,
        detail: {
          before: productAuditSnapshot(ctx.before),
          after: productAuditSnapshot(updated),
          changed: ctx.changed.filter((key) => !PRODUCT_DERIVED_COLUMNS.has(key)),
        },
      },
      { tx },
    );
    return toProductDto(detailRow);
  }
}

const PRICE_CHANGED_MESSAGE = '价格已被他人修改，请刷新后重试';

type PriceContext = {
  id: bigint;
  saleFrom: string;
  purchaseFrom: string | null;
};

type PricePatch = {
  data: { salePrice?: string; purchasePrice?: string | null };
  saleTo: string;
  purchaseTo: string | null;
};

@Injectable()
export class ProductPriceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly opLog: OperationLogService,
  ) {}

  async updatePrice(dto: ProductUpdatePriceDto, operator: AuthUser): Promise<ProductDto> {
    if (dto.salePrice !== undefined && dto.expectedSalePrice === undefined) {
      throw new BizException(ERR.VALIDATION.FAILED, '改价必须携带期望售价');
    }
    if (dto.purchasePrice !== undefined && dto.expectedPurchasePrice === undefined) {
      throw new BizException(ERR.VALIDATION.FAILED, '改价必须携带期望进货价');
    }

    return withWriteTx(
      this.prisma,
      {
        notFound: PRODUCT_NOT_FOUND,
        context: 'productUpdatePrice',
      },
      async (tx) => {
        const ctx = await this.loadPriceContext(tx, dto);
        this.assertExpectedPrices(dto, ctx);
        const patch = this.buildPricePatch(dto, ctx);
        if (patch.data.salePrice === undefined && patch.data.purchasePrice === undefined) {
          return toProductDto(await loadProductDetailRow(tx, ctx.id));
        }
        return this.persistPriceUpdate(tx, dto, ctx, patch, operator);
      },
    );
  }

  private async loadPriceContext(
    tx: Prisma.TransactionClient,
    dto: ProductUpdatePriceDto,
  ): Promise<PriceContext> {
    const id = toDbId(dto.id);
    const locked = await tx.$queryRaw<
      Array<{ sale_price: string; purchase_price: string | null }>
    >`
      SELECT sale_price::text AS sale_price, purchase_price::text AS purchase_price
      FROM products WHERE id = ${id} FOR NO KEY UPDATE
    `;
    const current = locked[0];
    if (!current) {
      throw new BizException(PRODUCT_NOT_FOUND.code, PRODUCT_NOT_FOUND.message);
    }
    return {
      id,
      saleFrom: exactMoney(current.sale_price),
      purchaseFrom: current.purchase_price != null ? exactMoney(current.purchase_price) : null,
    };
  }

  private assertExpectedPrices(dto: ProductUpdatePriceDto, ctx: PriceContext): void {
    if (
      dto.expectedSalePrice !== undefined &&
      !moneyEquals(dto.expectedSalePrice, ctx.saleFrom)
    ) {
      throw new BizException(ERR.PRODUCT.PRICE_CHANGED, PRICE_CHANGED_MESSAGE, {
        salePrice: ctx.saleFrom,
        purchasePrice: ctx.purchaseFrom,
      });
    }
    if (
      dto.expectedPurchasePrice !== undefined &&
      !moneyEquals(dto.expectedPurchasePrice, ctx.purchaseFrom)
    ) {
      throw new BizException(ERR.PRODUCT.PRICE_CHANGED, PRICE_CHANGED_MESSAGE, {
        salePrice: ctx.saleFrom,
        purchasePrice: ctx.purchaseFrom,
      });
    }
  }

  private buildPricePatch(dto: ProductUpdatePriceDto, ctx: PriceContext): PricePatch {
    const data: PricePatch['data'] = {};
    let saleTo = ctx.saleFrom;
    let purchaseTo = ctx.purchaseFrom;

    if (dto.salePrice !== undefined && !moneyEquals(dto.salePrice, ctx.saleFrom)) {
      saleTo = exactMoney(dto.salePrice);
      data.salePrice = saleTo;
    }
    if (dto.purchasePrice !== undefined) {
      const next = dto.purchasePrice == null ? null : exactMoney(dto.purchasePrice);
      if (!moneyEquals(next, ctx.purchaseFrom)) {
        purchaseTo = next;
        data.purchasePrice = next;
      }
    }
    return { data, saleTo, purchaseTo };
  }

  private async persistPriceUpdate(
    tx: Prisma.TransactionClient,
    dto: ProductUpdatePriceDto,
    ctx: PriceContext,
    patch: PricePatch,
    operator: AuthUser,
  ): Promise<ProductDto> {
    const updated = await tx.product.update({
      where: { id: ctx.id },
      data: { ...patch.data, version: { increment: 1 } },
    });

    await recordPriceHistory(tx, updated.id, operator.username, [
      { target: PRICE_TARGET.SALE, from: ctx.saleFrom, to: patch.saleTo },
      { target: PRICE_TARGET.PURCHASE, from: ctx.purchaseFrom, to: patch.purchaseTo },
    ]);
    const row = await loadProductDetailRow(tx, updated.id);

    let afterPurchasePrice: string | null = null;
    if (row.purchasePrice != null) afterPurchasePrice = exactMoney(row.purchasePrice.toString());

    await this.opLog.log(
      {
        userId: operator.id,
        username: operator.username,
        module: LOG_MODULES.PRODUCT,
        action: LOG_ACTIONS.PRODUCT_UPDATE_PRICE,
        targetId: updated.id,
        targetDesc: `商品改价 ${row.name}（${row.code}）`,
        detail: {
          before: { salePrice: ctx.saleFrom, purchasePrice: ctx.purchaseFrom },
          after: {
            salePrice: exactMoney(row.salePrice.toString()),
            purchasePrice: afterPurchasePrice,
          },
        },
      },
      { tx },
    );
    return toProductDto(row);
  }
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

@Injectable()
export class ProductDeleteService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryService,
    private readonly opLog: OperationLogService,
  ) {}

  async delete(dto: ProductDeleteDto, operator: AuthUser): Promise<{ success: true }> {
    const productId = toDbId(dto.id);

    return withWriteTx(
      this.prisma,
      {
        notFound: PRODUCT_NOT_FOUND,
        fk: {
          code: ERR.PRODUCT.IN_USE,
          message:
            '删除瞬间有新的库存或单据挂上了该商品，本次未删除，请刷新后重试；长期不用可改为停用',
        },
        context: 'productDelete',
      },
      async (tx) => {
        const before = await tx.product.findUnique({
          where: { id: productId },
          select: { id: true, version: true },
        });
        assertCasVersion(before, PRODUCT_CAS, dto.version);

        const lockedRows = await tx.$queryRaw<LockedProductRow[]>`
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
          WHERE id = ${productId}
          FOR UPDATE
        `;
        const locked = lockedRows[0];
        if (!locked) {
          throw new BizException(PRODUCT_NOT_FOUND.code, PRODUCT_NOT_FOUND.message);
        }
        if (locked.version !== dto.version) {
          throwVersionConflict({
            domain: 'product',
            ...PRODUCT_VERSION_CONFLICT,
            currentVersion: locked.version,
            expectedVersion: dto.version,
          });
        }

        const stockQty = await this.inventory.lockStockRows(tx, [productId]);
        await assertProductNotBlockedByDb(
          tx,
          productId,
          stockQty.get(String(productId)) ?? null,
          'delete',
        );

        await this.inventory.purgeZeroStock(tx, [productId]);
        await tx.product.deleteMany({ where: { id: productId } });

        await this.opLog.log(
          {
            userId: operator.id,
            username: operator.username,
            module: LOG_MODULES.PRODUCT,
            action: LOG_ACTIONS.PRODUCT_DELETE,
            targetId: productId,
            targetDesc: `商品 ${locked.name}（${locked.code}）`,
            detail: { snapshot: productAuditSnapshot(locked) },
          },
          { tx },
        );
        return { success: true as const };
      },
    );
  }
}

type QueryDb = Prisma.TransactionClient | PrismaService;

type PageRow = {
  id: bigint | null;
  code: string;
  name: string;
  aliases: string | null;
  categoryId: bigint | null;
  brandId: bigint | null;
  spec: string | null;
  unitId: bigint;
  salePrice: string;
  minStock: string | null;
  maxStock: string | null;
  status: string;
  version: number;
  remark: string | null;
  purchasePrice: string | null;
  createdAt: Date;
  categoryName: string | null;
  brandName: string | null;
  unitName: string | null;
  qty: string | null;
  totalCount: bigint | number;
};

type PriceHistoryRow = {
  productExists: boolean;
  id: bigint | null;
  target: PriceTarget;
  fromPrice: string | null;
  toPrice: string | null;
  username: string | null;
  createdAt: Date;
};

@Injectable()
export class ProductQueryService {
  constructor(private readonly prisma: PrismaService) {}

  async priceRefs(query: ProductPriceRefsQuery): Promise<ProductPriceRefsResult> {
    const ids = [...new Set(query.productIds.map((id) => toDbId(id)))];
    const rows = await this.prisma.product.findMany({
      where: { id: { in: ids } },
      select: { id: true, salePrice: true, purchasePrice: true },
    });
    return {
      list: rows.map((row) => ({
        productId: toWireId(row.id),
        salePrice: exactMoney(row.salePrice),
        purchasePrice: row.purchasePrice == null ? null : exactMoney(row.purchasePrice),
      })),
    };
  }

  async list(query: ProductListQuery) {
    if (query.keywords?.trim()) {
      return this.searchWithOrder({ ...query, keywords: query.keywords });
    }

    return this.runIdQuery(
      (_tx, categoryIds) =>
        Prisma.join(this.filterSqlConditions(query, categoryIds), ' AND '),
      Prisma.sql`id DESC`,
      query,
    );
  }

  private async resolveCategoryIds(
    query: Pick<ProductListQuery, 'categoryId' | 'uncategorized'>,
    source: CategoryEdgeSource = this.prisma,
  ): Promise<bigint[] | undefined> {
    if (!query.uncategorized && query.categoryId != null) {
      return loadCategorySubtreeIds(source, toDbId(query.categoryId));
    }
    return undefined;
  }

  private filterSqlConditions(
    query: Omit<ProductListQuery, 'page' | 'pageSize' | 'keywords'>,
    categoryIds: bigint[] | undefined,
  ): Prisma.Sql[] {
    const conditions: Prisma.Sql[] = [Prisma.sql`TRUE`];
    if (query.status) {
      conditions.push(Prisma.sql`status = ${query.status}::"ProductStatus"`);
    }
    if (query.brandId != null) {
      conditions.push(Prisma.sql`"brand_id" = ${toDbId(query.brandId)}`);
    }
    if (query.stock === PRODUCT_STOCK_FILTER.IN) {
      conditions.push(
        Prisma.sql`EXISTS (SELECT 1 FROM inventories i WHERE i.product_id = products.id AND i.qty > 0)`,
      );
    } else if (query.stock === PRODUCT_STOCK_FILTER.ZERO) {
      conditions.push(
        Prisma.sql`NOT EXISTS (SELECT 1 FROM inventories i WHERE i.product_id = products.id AND i.qty <> 0)`,
      );
    } else if (query.stock === PRODUCT_STOCK_FILTER.NEGATIVE) {
      conditions.push(
        Prisma.sql`EXISTS (SELECT 1 FROM inventories i WHERE i.product_id = products.id AND i.qty < 0)`,
      );
    }
    if (query.uncategorized) {
      conditions.push(Prisma.sql`"category_id" IS NULL`);
    } else if (categoryIds) {
      conditions.push(
        categoryIds.length === 0
          ? Prisma.sql`FALSE`
          : Prisma.sql`"category_id" IN (${Prisma.join(categoryIds)})`,
      );
    }
    return conditions;
  }

  private async searchWithOrder(query: ProductListQuery & { keywords: string }) {
    const plan = buildProductSearchPlan(query.keywords);
    if (plan.phrases.length === 0 && plan.words.length === 0) {
      return { list: [], total: 0 };
    }
    if (plan.phrases.length > 0) {
      const precise = await this.runSearchPhase(query, plan, 'precise');
      if (precise.total > 0) return precise;
      if (plan.words.length === 0) return precise;
    }
    return this.runSearchPhase(query, plan, 'fallback');
  }

  private async runSearchPhase(
    query: ProductListQuery & { keywords: string },
    plan: ProductSearchPlan,
    phase: 'precise' | 'fallback',
  ) {
    return this.runIdQuery(
      async (_db, categoryIds) => {
        const base = this.filterSqlConditions(query, categoryIds);
        return buildProductSearchWhere(this.prisma, plan, phase, base, 'products');
      },
      buildProductSearchOrder(plan),
      query,
    );
  }

  private async runIdQuery(
    buildWhere: (
      db: QueryDb,
      categoryIds: bigint[] | undefined,
    ) => Prisma.Sql | Promise<Prisma.Sql>,
    orderSql: Prisma.Sql,
    query: ProductListQuery,
  ) {
    const tx = this.prisma;
    const categoryIds = await this.resolveCategoryIds(query, tx);
    const whereSql = await buildWhere(tx, categoryIds);
    const offset = (query.page - 1) * query.pageSize;
    const rows = await tx.$queryRaw<PageRow[]>`
      WITH matched AS (
        SELECT * FROM products WHERE ${whereSql}
      ),
      page AS (
        SELECT id, row_number() OVER (ORDER BY ${orderSql}) AS rn
        FROM matched
        ORDER BY ${orderSql}
        LIMIT ${query.pageSize} OFFSET ${offset}
      ),
      total AS (
        SELECT count(*)::bigint AS total FROM matched
      )
      SELECT p.id, p.code, p.name, p.aliases,
             p.category_id AS "categoryId",
             p.brand_id AS "brandId",
             p.spec,
             p.unit_id AS "unitId",
             p.sale_price::text AS "salePrice",
             p.min_stock::text AS "minStock",
             p.max_stock::text AS "maxStock",
             p.status::text AS "status",
             p.version,
             p.remark,
             p.purchase_price::text AS "purchasePrice",
             p.created_at AS "createdAt",
             c.name AS "categoryName",
             b.name AS "brandName",
             u.name AS "unitName",
             i.qty::text AS "qty",
             t.total AS "totalCount"
      FROM total t
      LEFT JOIN page ON TRUE
      LEFT JOIN products p ON p.id = page.id
      LEFT JOIN categories c ON c.id = p.category_id
      LEFT JOIN brands b ON b.id = p.brand_id
      LEFT JOIN units u ON u.id = p.unit_id
      LEFT JOIN inventories i ON i.product_id = p.id
      ORDER BY page.rn
    `;
    const total = Number(rows[0]?.totalCount ?? 0);
    const list = rows
      .filter((row): row is PageRow & { id: bigint } => row.id != null)
      .map((row) => toProductDto(row));
    return { list, total };
  }

  async detail(id: bigint): Promise<ProductDto> {
    const row = await loadProductDetailRow(this.prisma, id);
    return toProductDto(row);
  }

  async priceHistory(id: string) {
    const productId = toDbId(id);
    const limit = PRODUCT_PRICE_HISTORY_LIMIT;
    const rows = await this.prisma.$queryRaw<PriceHistoryRow[]>`
      WITH history AS (
        SELECT id, target::text AS target, from_price::text AS "fromPrice",
               to_price::text AS "toPrice", username, created_at AS "createdAt"
        FROM product_price_history
        WHERE product_id = ${productId}
        ORDER BY created_at DESC, id DESC
        LIMIT ${limit + 1}
      ),
      existence AS (
        SELECT EXISTS (SELECT 1 FROM products WHERE id = ${productId}) AS "productExists"
      )
      SELECT e."productExists", h.id, h.target, h."fromPrice", h."toPrice", h.username, h."createdAt"
      FROM existence e LEFT JOIN history h ON TRUE
      ORDER BY h."createdAt" DESC NULLS LAST, h.id DESC
    `;
    if (!(rows[0]?.productExists ?? false)) {
      throw new BizException(PRODUCT_NOT_FOUND.code, PRODUCT_NOT_FOUND.message);
    }
    const items = rows.filter((r): r is PriceHistoryRow & { id: bigint } => r.id != null);
    return {
      list: items.slice(0, limit).map((r) => ({
        id: toWireId(r.id),
        target: r.target,
        fromPrice: r.fromPrice != null ? exactMoney(r.fromPrice) : null,
        toPrice: r.toPrice != null ? exactMoney(r.toPrice) : null,
        username: r.username,
        createdAt: formatDateTime(r.createdAt),
      })),
      hasMore: items.length > limit,
    };
  }

}

type SuggestDb = Pick<Prisma.TransactionClient, '$queryRaw' | 'brand'>;

type SuggestRow = {
  id: bigint;
  code: string;
  name: string;
  spec: string | null;
  status: string;
  salePrice: string;
  purchasePrice: string | null;
  brandName: string | null;
  unitName: string;
  qty: string | null;
};

@Injectable()
export class ProductSuggestService {
  constructor(private readonly prisma: PrismaService) {}

  async suggest(query: ProductSuggestQuery): Promise<ProductSuggestResult> {
    const q = (query.keywords ?? '').trim();
    const limit = query.limit ?? 20;
    if (!q) return { list: [], hasMore: false };
    return this.suggestWith(this.prisma as unknown as SuggestDb, q, limit);
  }

  private async suggestWith(db: SuggestDb, q: string, limit: number): Promise<ProductSuggestResult> {
    const plan = buildProductSearchPlan(q);
    if (plan.words.length === 0 && plan.phrases.length === 0) {
      return { list: [], hasMore: false };
    }
    const rows = await this.queryPhase(db, plan, limit);
    const hasMore = rows.length > limit;
    const pageRows = rows.slice(0, limit);
    const list: ProductSuggestItemDto[] = pageRows.map((row) => ({
      id: toWireId(row.id),
      code: row.code,
      name: row.name,
      spec: row.spec,
      brandName: row.brandName,
      unitName: row.unitName,
      salePrice: exactMoney(row.salePrice),
      purchasePrice: row.purchasePrice == null ? null : exactMoney(row.purchasePrice),
      qty: row.qty == null ? '0.00' : exactQuantity(row.qty),
      status: row.status as ProductSuggestItemDto['status'],
    }));
    return { list, hasMore };
  }

  private async queryPhase(db: SuggestDb, plan: ProductSearchPlan, limit: number): Promise<SuggestRow[]> {
    const base = [Prisma.sql`status = ${PRODUCT_STATUS.ENABLED}::"ProductStatus"`];
    const whereSql = await buildProductSearchWhere(db, plan, 'precise', base, 'products');
    const orderSql = buildProductSearchOrder(plan);
    const preciseRows = await this.runQuery(db, whereSql, orderSql, limit);
    if (preciseRows.length > 0 || plan.phrases.length === 0 || plan.words.length === 0) {
      return preciseRows;
    }
    const fallbackWhere = await buildProductSearchWhere(db, plan, 'fallback', base, 'products');
    return this.runQuery(db, fallbackWhere, orderSql, limit);
  }

  private runQuery(db: SuggestDb, whereSql: Prisma.Sql, orderSql: Prisma.Sql, limit: number): Promise<SuggestRow[]> {
    return db.$queryRaw<SuggestRow[]>`
      WITH matched AS (
        SELECT id, row_number() OVER (ORDER BY ${orderSql}) AS rn
        FROM products
        WHERE ${whereSql}
        ORDER BY ${orderSql}
        LIMIT ${limit + 1}
      )
      SELECT p.id, p.code, p.name, p.spec, p.status::text AS status,
             p.sale_price::text AS "salePrice",
             p.purchase_price::text AS "purchasePrice",
             b.name AS "brandName", u.name AS "unitName",
             i.qty::text AS qty, m.rn
      FROM matched m
      JOIN products p ON p.id = m.id
      LEFT JOIN brands b ON b.id = p.brand_id
      LEFT JOIN units u ON u.id = p.unit_id
      LEFT JOIN inventories i ON i.product_id = p.id
      ORDER BY m.rn
    `;
  }
}

@Injectable()
export class ProductBatchService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryService,
    private readonly opLog: OperationLogService,
  ) {}

  async batchCategory(
    dto: ProductBatchCategoryDto,
    operator: AuthUser,
  ): Promise<ProductBatchCategoryResult> {
    const ids = dto.ids.map((n) => toDbId(n));
    const targetCategoryId = dto.categoryId != null ? toDbId(dto.categoryId) : null;

    return withWriteTx(
      this.prisma,
      {
        fk: {
          code: ERR.PRODUCT.CATEGORY_NOT_FOUND,
          message: '目标分类不存在或已被删除，请刷新后重试',
        },
        context: 'productBatchCategory',
      },
      async (tx) => {
        if (dto.categoryId != null) {
          await lockCategoryRow(tx, dto.categoryId);
        }
        const result = await tx.product.updateManyAndReturn({

          where: {
            id: { in: ids },
            ...(targetCategoryId == null
              ? { NOT: { categoryId: null } }
              : { OR: [{ categoryId: null }, { categoryId: { not: targetCategoryId } }] }),
          },
          data: {
            categoryId: targetCategoryId,

            version: { increment: 1 },
          },
          select: { id: true },
        });
        const changedIds = result.map((r) => toWireId(r.id));
        const changedSet = new Set(result.map((r) => r.id));
        const restIds = ids.filter((id) => !changedSet.has(id));
        const existingSet = new Set(
          restIds.length > 0
            ? (await tx.product.findMany({ where: { id: { in: restIds } }, select: { id: true } })).map(
                (r) => r.id,
              )
            : [],
        );
        const skipped = restIds.map((id) => ({
          id: toWireId(id),
          reason: existingSet.has(id) ? BATCH_SKIP_REASON.ALREADY : BATCH_SKIP_REASON.MISSING,
        }));
        await this.opLog.log(
          {
            userId: operator.id,
            username: operator.username,
            module: LOG_MODULES.PRODUCT,
            action: LOG_ACTIONS.PRODUCT_BATCH_CATEGORY,
            targetDesc: `商品批量改分类（${changedIds.length} 个）`,
            detail: {
              count: changedIds.length,
              categoryId: dto.categoryId,
              ids: changedIds,
              skipped: skipped.length,
            },
          },
          { tx },
        );
        return { updated: changedIds.length, skipped };
      },
    );
  }

  async batchStatus(
    dto: ProductBatchStatusDto,
    operator: AuthUser,
  ): Promise<ProductBatchStatusResult> {
    return runBatchStatus({
      prisma: this.prisma,
      opLog: this.opLog,
      operator,
      ids: dto.ids,
      status: dto.status,
      statusLabel: PRODUCT_STATUS_NAMES[dto.status],
      context: 'productBatchStatus',
      label: '商品',
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.PRODUCT_BATCH_STATUS,
      markChanged: (tx, ids, status) =>
        tx.product.updateManyAndReturn({
          where: { id: { in: ids }, status: { not: status } },
          data: { status, version: { increment: 1 } },
          select: { id: true },
        }),
      findExisting: (tx, rest) =>
        tx.product.findMany({ where: { id: { in: rest } }, select: { id: true } }),
    });
  }

  private async loadBatchDeleteFacts(
    tx: Prisma.TransactionClient,
    targets: bigint[],
  ): Promise<{
    locked: Array<{ id: bigint; name: string }>;
    skipped: ProductBatchDeleteResult['skipped'];
    recordCount: Map<string, number>;
    stockQty: Map<string, string>;
    refCounts: Map<bigint, number>;
  }> {
    const skipped: ProductBatchDeleteResult['skipped'] = [];
    const recordCount = new Map<string, number>();
    const stockQty = new Map<string, string>();
    const refCounts = new Map<bigint, number>();
    let locked: Array<{ id: bigint; name: string }> = [];

    if (targets.length === 0) {
      return { locked, skipped, recordCount, stockQty, refCounts };
    }

    const idList = Prisma.join(targets.map((id) => Prisma.sql`${id}::bigint`));
    locked = await tx.$queryRaw<Array<{ id: bigint; name: string }>>`
      SELECT id, name FROM products WHERE id IN (${idList}) ORDER BY id FOR UPDATE
    `;
    const lockedQty = await this.inventory.lockStockRows(tx, targets);
    for (const [id, qty] of lockedQty) stockQty.set(id, qty);

    const alive = new Set(locked.map((r) => String(r.id)));
    for (const id of targets) {
      if (!alive.has(String(id))) {
        skipped.push({
          id: toWireId(id),
          name: `#${id}`,
          reason: '不存在或已被删除',
          reasonCode: PRODUCT_BATCH_DELETE_SKIP_REASON.MISSING,
        });
      }
    }

    const aliveIds = locked.map((r) => r.id);
    if (aliveIds.length > 0) {
      const recorded = await tx.inventoryRecord.groupBy({
        by: ['productId'],
        where: { productId: { in: aliveIds } },
        _count: { _all: true },
      });
      for (const r of recorded) recordCount.set(r.productId.toString(), r._count._all);

      const refed = await findReferencedProductIds(tx, aliveIds);
      for (const [id, count] of refed) refCounts.set(id, count);
    }

    return { locked, skipped, recordCount, stockQty, refCounts };
  }

  async batchDelete(
    dto: ProductBatchIdsDto,
    operator: AuthUser,
  ): Promise<ProductBatchDeleteResult> {
    const targets = [...new Set(dto.ids.map((n) => toDbId(n)))].sort((a, b) =>
      a < b ? -1 : a > b ? 1 : 0,
    );

    return withWriteTx(
      this.prisma,
      {
        fk: {
          code: ERR.PRODUCT.IN_USE,
          message:
            '部分商品在删除瞬间被新的库存或单据挂上，本次未删除任何商品，请刷新后重试；长期不用可改为停用',
        },
        context: 'productBatchDelete',
      },
      async (tx) => {
        const attempted = dto.ids.length;
        const { locked, skipped, recordCount, stockQty, refCounts } =
          await this.loadBatchDeleteFacts(tx, targets);

        const deletable: bigint[] = [];
        const candidates: Array<{ id: string; name: string }> = [];
        for (const r of locked) {
          const key = String(r.id);
          const records = recordCount.get(key) ?? 0;
          const refs = refCounts.get(r.id) ?? 0;
          const qty = stockQty.get(key) ?? null;
          const block = classifyProductDeleteBlock({
            hasStock: qty != null && !dec(qty).isZero(),
            recordCount: records,
            refCount: refs,
          });
          if (block === PRODUCT_BATCH_DELETE_SKIP_REASON.REFERENCED) {
            skipped.push({
              id: toWireId(r.id),
              name: r.name,
              reason: `已被 ${refs} 条单据明细引用（销售/退货）`,
              reasonCode: PRODUCT_BATCH_DELETE_SKIP_REASON.REFERENCED,
            });
          } else if (block === PRODUCT_BATCH_DELETE_SKIP_REASON.HAS_STOCK) {
            skipped.push({
              id: toWireId(r.id),
              name: r.name,
              reason: '仍有库存',
              reasonCode: PRODUCT_BATCH_DELETE_SKIP_REASON.HAS_STOCK,
            });
          } else if (block === PRODUCT_BATCH_DELETE_SKIP_REASON.HAS_RECORDS) {
            skipped.push({
              id: toWireId(r.id),
              name: r.name,
              reason: `有 ${records} 条历史流水`,
              reasonCode: PRODUCT_BATCH_DELETE_SKIP_REASON.HAS_RECORDS,
            });
          } else {
            deletable.push(r.id);
            candidates.push({ id: toWireId(r.id), name: r.name });
          }
        }

        let deleted = 0;
        if (deletable.length > 0) {
          await this.inventory.purgeZeroStock(tx, deletable);
          const result = await tx.product.deleteMany({ where: { id: { in: deletable } } });
          deleted = result.count;
        }

        await this.opLog.log(
          {
            userId: operator.id,
            username: operator.username,
            module: LOG_MODULES.PRODUCT,
            action: LOG_ACTIONS.PRODUCT_BATCH_DELETE,
            targetDesc: `商品批量删除（${deleted} 个，跳过 ${skipped.length} 个）`,
            detail: { attempted, deleted, candidates, skipped },
          },
          { tx },
        );
        return { deleted, skipped };
      },
    );
  }
}
