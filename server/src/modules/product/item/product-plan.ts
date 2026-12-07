import {
  formatProductLabel,
  LOG_ACTIONS,
  LOG_MODULES,
  type BatchStatusResult,
  type ProductBatchDeleteResult,
} from '@butler/api-contracts';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { exactMoney, exactMoneyNullable, exactQuantityNullable } from '@butler/money-kernel';
import { toWireId, toWireIdOrNull } from '../../../common/utils/wire-id.js';
import type {
  OperationLogActor,
  OperationLogEntry,
} from '../../../common/logger/operation-log.js';
import type { ProductSearchPhase, ProductSearchPlan } from './product-search.js';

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

type ProductAuditRowLabel = ProductAuditRow & { brandName?: string | null };

function productTargetDesc(r: ProductAuditRowLabel): string {
  return `商品 ${formatProductLabel({
    name: r.name,
    spec: r.spec,
    brandName: r.brandName ?? null,
    code: r.code,
  })}`;
}

export function productAuditSnapshot(r: ProductAuditRow, brandName: string | null = null) {
  return {
    code: r.code,
    name: r.name,
    spec: r.spec,
    aliases: r.aliases,
    categoryId: toWireIdOrNull(r.categoryId),
    brandId: toWireIdOrNull(r.brandId),
    brandName,
    unitId: toWireId(r.unitId),
    minStock: exactQuantityNullable(r.minStock),
    maxStock: exactQuantityNullable(r.maxStock),
    salePrice: exactMoney(r.salePrice),
    purchasePrice: exactMoneyNullable(r.purchasePrice),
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

export function productCreateLogEntry(
  operator: OperationLogActor,
  created: ProductAuditRowLabel & { id: bigint; name: string; code: string },
  extra: { openingQty: string | null; codeAutoAssigned: boolean },
): OperationLogEntry {
  return {
    userId: operator.id,
    username: operator.username,
    module: LOG_MODULES.PRODUCT,
    action: LOG_ACTIONS.PRODUCT_CREATE,
    targetId: created.id,
    targetDesc: productTargetDesc(created),
    detail: {
      ...(extra.openingQty != null ? { initialQty: extra.openingQty } : {}),
      ...(extra.codeAutoAssigned ? { codeAutoAssigned: true } : {}),
      snapshot: productAuditSnapshot(created, created.brandName ?? null),
    },
  };
}

export function productUpdateLogEntry(
  operator: OperationLogActor,
  input: {
    updated: ProductAuditRowLabel & { id: bigint; name: string; code: string };
    before: ProductAuditRowLabel;
    changed: readonly string[];
    unitNames?: { from: string; to: string };
    derivedOnly: boolean;
  },
): OperationLogEntry {
  return {
    userId: operator.id,
    username: operator.username,
    module: LOG_MODULES.PRODUCT,
    action: LOG_ACTIONS.PRODUCT_UPDATE,
    targetId: input.updated.id,
    targetDesc: productTargetDesc(input.updated),
    detail: {
      before: productAuditSnapshot(input.before, input.before.brandName ?? null),
      after: productAuditSnapshot(input.updated, input.updated.brandName ?? null),
      changed: [...input.changed],
      ...(input.unitNames
        ? {
            unitChange: {
              from: input.unitNames.from,
              to: input.unitNames.to,
              pricesRetained: true,
            },
          }
        : {}),
      ...(input.derivedOnly ? { derivedRebuild: true } : {}),
    },
  };
}

export function productDeleteLogEntry(
  operator: OperationLogActor,
  row: ProductAuditRowLabel & { id: bigint; name: string; code: string },
): OperationLogEntry {
  return {
    userId: operator.id,
    username: operator.username,
    module: LOG_MODULES.PRODUCT,
    action: LOG_ACTIONS.PRODUCT_DELETE,
    targetId: row.id,
    targetDesc: productTargetDesc(row),
    detail: { snapshot: productAuditSnapshot(row, row.brandName ?? null) },
  };
}

export function productUpdatePriceLogEntry(
  operator: OperationLogActor,
  row: ProductAuditRowLabel & { id: bigint; name: string; code: string },
  prices: {
    before: ProductAuditRowLabel;
    after: ProductAuditRowLabel;
    changedFields: readonly string[];
  },
): OperationLogEntry {
  return {
    userId: operator.id,
    username: operator.username,
    module: LOG_MODULES.PRODUCT,
    action: LOG_ACTIONS.PRODUCT_UPDATE_PRICE,
    targetId: row.id,
    targetDesc: `商品改价 ${productTargetDesc(row)}`,
    detail: {
      before: productAuditSnapshot(prices.before, prices.before.brandName ?? null),
      after: productAuditSnapshot(prices.after, prices.after.brandName ?? null),
      changed: [...prices.changedFields],
    },
  };
}

export function categoryChangeWhere(target: bigint | null): Prisma.ProductWhereInput {
  return target == null
    ? { NOT: { categoryId: null } }
    : { OR: [{ categoryId: null }, { categoryId: { not: target } }] };
}

export function productBatchCategoryLogEntry(
  operator: OperationLogActor,
  detail: { categoryId: string | null; changed: string[]; skipped: BatchStatusResult['skipped'] },
): OperationLogEntry {
  return {
    userId: operator.id,
    username: operator.username,
    module: LOG_MODULES.PRODUCT,
    action: LOG_ACTIONS.PRODUCT_BATCH_CATEGORY,
    targetDesc: `商品批量改分类（${detail.changed.length} 个，跳过 ${detail.skipped.length} 个）`,
    detail: {
      count: detail.changed.length,
      categoryId: detail.categoryId,
      ids: detail.changed,
      skipped: detail.skipped,
    },
  };
}

export function productBatchDeleteLogEntry(
  operator: OperationLogActor,
  detail: {
    attempted: number;
    deleted: number;
    candidates: Array<{ id: string; snapshot: ReturnType<typeof productAuditSnapshot> }>;
    skipped: ProductBatchDeleteResult['skipped'];
  },
): OperationLogEntry {
  return {
    userId: operator.id,
    username: operator.username,
    module: LOG_MODULES.PRODUCT,
    action: LOG_ACTIONS.PRODUCT_BATCH_DELETE,
    targetDesc: `商品批量删除（${detail.deleted} 个，跳过 ${detail.skipped.length} 个）`,
    detail: {
      attempted: detail.attempted,
      deleted: detail.deleted,
      candidates: detail.candidates,
      skipped: detail.skipped,
    },
  };
}

export type ProductSearchPhaseOutcome = { phase: ProductSearchPhase; total: number };

export function nextProductSearchPhase(
  plan: ProductSearchPlan,
  executed: readonly ProductSearchPhaseOutcome[],
): ProductSearchPhase | null {
  const totals = new Map<ProductSearchPhase, number>(executed.map((e) => [e.phase, e.total]));
  const precise = totals.get('precise');
  const fallback = totals.get('fallback');
  if (plan.phrases.length > 0 && precise === undefined) return 'precise';
  if (precise !== undefined && (precise > 0 || plan.words.length === 0)) return null;
  if (fallback === undefined) return 'fallback';
  if (fallback > 0 || plan.looseWords == null) return null;
  if (!totals.has('fallback-split')) return 'fallback-split';
  return null;
}

export function nextProductSuggestPhase(
  plan: ProductSearchPlan,
  executed: readonly ProductSearchPhaseOutcome[],
): ProductSearchPhase | null {
  const totals = new Map<ProductSearchPhase, number>(executed.map((e) => [e.phase, e.total]));
  const precise = totals.get('precise');
  if (precise === undefined) return 'precise';
  if (precise > 0 || plan.phrases.length === 0 || plan.words.length === 0) return null;
  const fallback = totals.get('fallback');
  if (fallback === undefined) return 'fallback';
  if (fallback > 0 || plan.looseWords == null) return null;
  if (!totals.has('fallback-split')) return 'fallback-split';
  return null;
}
