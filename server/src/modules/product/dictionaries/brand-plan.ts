import {
  BRAND_STATUS,
  BRAND_UPDATE_FIELDS,
  ERR,
  LOG_ACTIONS,
  LOG_MODULES,
  normalizeForDup,
  type BrandDto,
  type BrandListQuery,
  type BrandSaveDto,
  type BrandUpdateDto,
} from '@butler/api-contracts';
import { Prisma } from '../../../generated/prisma-client/client.js';
import type { CasDomain, CasPatch } from '../../../common/crud/cas.js';
import { casAuditDetail } from '../../../common/crud/audit-detail.js';
import { changedFields } from '../../../common/crud/changed-fields.js';
import { formatDateTime } from '../../../common/utils/date.js';
import { toWireId } from '../../../common/utils/wire-id.js';
import type {
  OperationLogActor,
  OperationLogEntry,
} from '../../../common/logger/operation-log.js';
import { buildBrandSearchText } from './brand-search-text.js';
import type { ProductSearchPhase, ProductSearchPlan } from '../../../common/search/engine.js';

export type BrandUpdateField = (typeof BRAND_UPDATE_FIELDS)[number];

export const BRAND_ROW_SELECT = {
  id: true,
  name: true,
  status: true,
  remark: true,
  createdAt: true,
  version: true,
} satisfies Prisma.BrandSelect;

export type BrandRow = Prisma.BrandGetPayload<{ select: typeof BRAND_ROW_SELECT }>;

export function brandListConditions(query: BrandListQuery): Prisma.Sql[] {
  const conditions: Prisma.Sql[] = [Prisma.sql`TRUE`];
  if (query.status) conditions.push(Prisma.sql`status = ${query.status}::"BrandStatus"`);
  return conditions;
}

export const BRAND_NOT_FOUND = {
  code: ERR.DICTIONARY.BRAND_NOT_FOUND,
  message: '品牌不存在或已被删除',
} as const;

export const BRAND_CAS: CasDomain = {
  domain: 'brand',
  notFound: BRAND_NOT_FOUND,
  conflict: {
    code: ERR.DICTIONARY.BRAND_VERSION_CONFLICT,
    message: '该品牌已被他人修改，请刷新后重试',
  },
};

export const BRAND_DUP_CREATE = {
  code: ERR.DICTIONARY.BRAND_EXISTS,
  message: '品牌名称已存在；若属已停用的品牌，请在品牌管理中取消「隐藏停用品牌」后启用',
} as const;

export const BRAND_DUP_UPDATE = {
  code: ERR.DICTIONARY.BRAND_EXISTS,
  message: '品牌名称已存在（停用档同样占用名称）；请换一个名称，或到品牌管理核对同名档案',
} as const;

export const BRAND_IN_USE_REASON = '已被商品引用';

export const BRAND_IN_USE_MESSAGE = '该品牌已被商品引用，无法删除';

export const BRAND_DELETE_RACE_MESSAGE = '删除瞬间有商品挂上了该品牌，本次未删除，请刷新后重试';

export const BRAND_BATCH_DELETE_RACE_MESSAGE = '删除瞬间有商品挂上了引用，本次未删除任何品牌，请刷新后重试';

export type BrandUpdateBefore = {
  name: string;
  status: string;
  remark: string | null;
};

export type BrandUpdatePlan = {
  patch: CasPatch<Prisma.BrandUpdateManyMutationInput>;
  changedFields: BrandUpdateField[];
};

export function brandDerivedColumns(name: string): { nameNorm: string; searchText: string } {
  return {
    nameNorm: normalizeForDup(name),
    searchText: buildBrandSearchText(name),
  };
}

export function planBrandUpdate(dto: BrandUpdateDto, before: BrandUpdateBefore): BrandUpdatePlan {
  const changedSet = changedFields(BRAND_UPDATE_FIELDS, dto, before);
  const patch: CasPatch<Prisma.BrandUpdateManyMutationInput> = {};
  const name = dto.name;
  if (name !== undefined && changedSet.has('name')) {
    patch.name = name;
    const derived = brandDerivedColumns(name);
    patch.nameNorm = derived.nameNorm;
    patch.searchText = derived.searchText;
  }
  if (dto.status !== undefined && changedSet.has('status')) patch.status = dto.status;
  if (dto.remark !== undefined && changedSet.has('remark')) patch.remark = dto.remark;
  return {
    patch,
    changedFields: BRAND_UPDATE_FIELDS.filter((field) => changedSet.has(field)),
  };
}

export function toBrandCreateData(dto: BrandSaveDto) {
  return {
    name: dto.name,
    ...brandDerivedColumns(dto.name),
    status: BRAND_STATUS.ENABLED,
    remark: dto.remark ?? null,
  };
}

export type BrandDtoSource = {
  id: bigint;
  name: string;
  status: string;
  remark: string | null;
  createdAt: Date;
  version: number;
};

export function toBrandDto(r: BrandDtoSource): BrandDto {
  return {
    id: toWireId(r.id),
    name: r.name,
    status: r.status as BrandDto['status'],
    remark: r.remark,
    createdAt: formatDateTime(r.createdAt),
    version: r.version,
  };
}

export function brandAuditSnapshot(row: {
  name: string;
  status: string;
  remark: string | null;
}): Record<string, unknown> {
  return { name: row.name, status: row.status, remark: row.remark };
}

export function brandCreateLogEntry(operator: OperationLogActor, created: BrandRow): OperationLogEntry {
  return {
    userId: operator.id,
    username: operator.username,
    module: LOG_MODULES.PRODUCT,
    action: LOG_ACTIONS.BRAND_CREATE,
    targetId: created.id,
    targetDesc: `品牌 ${created.name}`,
    detail: { snapshot: brandAuditSnapshot(created) },
  };
}

export function brandUpdateLogEntry(
  operator: OperationLogActor,
  before: BrandUpdateBefore,
  row: BrandRow,
  changedFields: readonly string[],
): OperationLogEntry {
  return {
    userId: operator.id,
    username: operator.username,
    module: LOG_MODULES.PRODUCT,
    action: LOG_ACTIONS.BRAND_UPDATE,
    targetId: row.id,
    targetDesc: `品牌 ${row.name}`,
    detail: casAuditDetail(before, row, changedFields),
  };
}

export type BrandSearchPhaseOutcome = { phase: ProductSearchPhase; total: number };

export function nextBrandSearchPhase(
  plan: ProductSearchPlan,
  executed: readonly BrandSearchPhaseOutcome[],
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
