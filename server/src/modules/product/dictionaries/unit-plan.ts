import {
  ERR,
  LOG_ACTIONS,
  LOG_MODULES,
  UNIT_STATUS,
  UNIT_UPDATE_FIELDS,
  normalizeForDup,
  type UnitDto,
  type UnitListQuery,
  type UnitSaveDto,
  type UnitUpdateDto,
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
import { containsPattern } from '../../../common/utils/like-escape.js';

export function unitListConditions(query: UnitListQuery): Prisma.Sql[] {
  const conditions: Prisma.Sql[] = [Prisma.sql`TRUE`];
  if (query.status) conditions.push(Prisma.sql`status = ${query.status}::"UnitStatus"`);
  if (query.keyword) {
    const pattern = containsPattern(query.keyword);
    conditions.push(Prisma.sql`name ILIKE ${pattern}`);
  }
  return conditions;
}

export type UnitUpdateField = (typeof UNIT_UPDATE_FIELDS)[number];

export const UNIT_ROW_SELECT = {
  id: true,
  name: true,
  status: true,
  createdAt: true,
  version: true,
} satisfies Prisma.UnitSelect;

export type UnitRow = Prisma.UnitGetPayload<{ select: typeof UNIT_ROW_SELECT }>;

export const UNIT_NOT_FOUND = {
  code: ERR.DICTIONARY.UNIT_NOT_FOUND,
  message: '单位不存在或已被删除',
} as const;

export const UNIT_CAS: CasDomain = {
  domain: 'unit',
  notFound: UNIT_NOT_FOUND,
  conflict: {
    code: ERR.DICTIONARY.UNIT_VERSION_CONFLICT,
    message: '该单位已被他人修改，请刷新后重试',
  },
};

export const UNIT_DUP_CREATE = {
  code: ERR.DICTIONARY.UNIT_EXISTS,
  message: '单位名称已存在；若属已停用的单位，请在单位管理中取消「隐藏停用单位」后启用',
} as const;

export const UNIT_DUP_UPDATE = {
  code: ERR.DICTIONARY.UNIT_EXISTS,
  message: '单位名称已存在（停用档同样占用名称）；请换一个名称，或到单位管理核对同名档案',
} as const;

export const UNIT_IN_USE_REASON = '已被商品引用';

export const UNIT_IN_USE_MESSAGE = '该单位已被商品引用，无法删除';

export const UNIT_DELETE_RACE_MESSAGE = '删除瞬间有商品挂上了该单位，本次未删除，请刷新后重试';

export const UNIT_BATCH_DELETE_RACE_MESSAGE = '删除瞬间有商品挂上了引用，本次未删除任何单位，请刷新后重试';

export type UnitUpdateBefore = {
  name: string;
  status: string;
};

export type UnitUpdatePlan = {
  patch: CasPatch<Prisma.UnitUpdateManyMutationInput>;
  changedFields: UnitUpdateField[];
};

export function planUnitUpdate(dto: UnitUpdateDto, before: UnitUpdateBefore): UnitUpdatePlan {
  const changedSet = changedFields(UNIT_UPDATE_FIELDS, dto, before);
  const patch: CasPatch<Prisma.UnitUpdateManyMutationInput> = {};
  const name = dto.name;
  if (name !== undefined && changedSet.has('name')) {
    patch.name = name;
    patch.nameNorm = normalizeForDup(name);
  }
  if (dto.status !== undefined && changedSet.has('status')) patch.status = dto.status;
  return {
    patch,
    changedFields: UNIT_UPDATE_FIELDS.filter((field) => changedSet.has(field)),
  };
}

export function toUnitCreateData(dto: UnitSaveDto) {
  return {
    name: dto.name,
    nameNorm: normalizeForDup(dto.name),
    status: UNIT_STATUS.ENABLED,
  };
}

export type UnitDtoSource = {
  id: bigint;
  name: string;
  status: string;
  createdAt: Date;
  version: number;
};

export function toUnitDto(r: UnitDtoSource): UnitDto {
  return {
    id: toWireId(r.id),
    name: r.name,
    status: r.status as UnitDto['status'],
    createdAt: formatDateTime(r.createdAt),
    version: r.version,
  };
}

export function unitAuditSnapshot(row: {
  name: string;
  status: string;
}): Record<string, unknown> {
  return { name: row.name, status: row.status };
}

export function unitCreateLogEntry(operator: OperationLogActor, created: UnitRow): OperationLogEntry {
  return {
    userId: operator.id,
    username: operator.username,
    module: LOG_MODULES.PRODUCT,
    action: LOG_ACTIONS.UNIT_CREATE,
    targetId: created.id,
    targetDesc: `单位 ${created.name}`,
    detail: { snapshot: unitAuditSnapshot(created) },
  };
}

export function unitUpdateLogEntry(
  operator: OperationLogActor,
  before: UnitUpdateBefore,
  row: UnitRow,
  changedFields: readonly string[],
): OperationLogEntry {
  return {
    userId: operator.id,
    username: operator.username,
    module: LOG_MODULES.PRODUCT,
    action: LOG_ACTIONS.UNIT_UPDATE,
    targetId: row.id,
    targetDesc: `单位 ${row.name}`,
    detail: casAuditDetail(before, row, changedFields),
  };
}
