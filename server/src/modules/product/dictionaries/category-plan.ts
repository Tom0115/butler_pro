import {
  CATEGORY_MAX_LEVEL,
  CATEGORY_SORT_ORDER_MAX,
  ERR,
  LOG_ACTIONS,
  LOG_MODULES,
  normalizeForDup,
  type CategoryNodeDto,
  type CategoryUpdateDto,
} from '@butler/api-contracts';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import type {
  OperationLogActor,
  OperationLogEntry,
} from '../../../common/logger/operation-log.js';
import type { CasDomain } from '../../../common/crud/cas.js';
import { toDbId, toWireId, toWireIdOrNull } from '../../../common/utils/wire-id.js';
import {
  categoryDepthOf,
  categoryInSubtreeOf,
  categorySubtreeDepthOf,
  maxSiblingSortOrder,
} from './category-tree.js';

export type CategoryRow = {
  id: bigint;
  parentId: bigint | null;
  name: string;
  sortOrder: number;
  version: number;
};

export const CATEGORY_ROW_SELECT = {
  id: true,
  parentId: true,
  name: true,
  sortOrder: true,
  version: true,
} as const;

export const CATEGORY_ROWS_MAX = 5_000;

export const CATEGORY_NAME_DUPLICATED = {
  code: ERR.PRODUCT.NAME_DUPLICATED,
  message: '同级下已存在同名分类',
} as const;

export const CATEGORY_NOT_FOUND = {
  code: ERR.DICTIONARY.CATEGORY_NOT_FOUND,
  message: '分类不存在或已被删除',
} as const;

export const CATEGORY_PARENT_NOT_FOUND = {
  code: ERR.DICTIONARY.CATEGORY_NOT_FOUND,
  message: '上级分类不存在',
} as const;

export const CATEGORY_DELETE_FK_IN_USE = {
  code: ERR.PRODUCT.IN_USE,
  message: '删除瞬间有商品挂上了该分类，本次未删除，请刷新后重试',
} as const;

export const CATEGORY_CAS: CasDomain = {
  domain: 'category',
  notFound: CATEGORY_NOT_FOUND,
  conflict: {
    code: ERR.DICTIONARY.CATEGORY_VERSION_CONFLICT,
    message: '该分类已被他人修改，请刷新后重试',
  },
};

export function assertRowsWithinCapacity(rows: readonly CategoryRow[]): void {
  if (rows.length > CATEGORY_ROWS_MAX) {
    throw new BizException(
      ERR.DICTIONARY.CATEGORY_CAPACITY_EXCEEDED,
      `分类总数超过 ${CATEGORY_ROWS_MAX}，暂不支持新增/移动分类；请先删除无用分类后再试`,
    );
  }
}

export function nextSiblingSortOrder(
  rows: readonly { parentId: bigint | null; sortOrder: number }[],
  parentId: bigint | null,
): number {
  const next = (maxSiblingSortOrder(rows, parentId) ?? 0) + 1;
  if (next > CATEGORY_SORT_ORDER_MAX) {
    throw new BizException(
      ERR.DICTIONARY.CATEGORY_CAPACITY_EXCEEDED,
      `同级分类排序号已达上限 ${CATEGORY_SORT_ORDER_MAX}，请先删除无用分类后再试`,
    );
  }
  return next;
}

export function assertSiblingNameAvailable(
  rows: readonly CategoryRow[],
  name: string,
  parentId: bigint | null,
  excludeId?: bigint,
): void {
  const key = normalizeForDup(name);
  const dup = rows.some(
    (r) => r.parentId === parentId && r.id !== excludeId && normalizeForDup(r.name) === key,
  );
  if (dup) {
    throw new BizException(CATEGORY_NAME_DUPLICATED.code, CATEGORY_NAME_DUPLICATED.message);
  }
}

export type CategoryCreatePlan = {
  parentId: bigint | null;
  parent: CategoryRow | null;
  sortOrder: number;
};

export function planCategoryCreate(
  rows: readonly CategoryRow[],
  input: { name: string; parentId: bigint | null },
): CategoryCreatePlan {
  const parent = input.parentId != null ? (rows.find((r) => r.id === input.parentId) ?? null) : null;
  if (input.parentId != null && !parent) {
    throw new BizException(CATEGORY_PARENT_NOT_FOUND.code, CATEGORY_PARENT_NOT_FOUND.message);
  }

  if (parent) {
    const parentDepth = categoryDepthOf(rows, parent.id);
    if (parentDepth + 1 > CATEGORY_MAX_LEVEL) {
      throw new BizException(
        ERR.DICTIONARY.CATEGORY_LEVEL_EXCEEDED,
        `分类最多 ${CATEGORY_MAX_LEVEL} 级，该上级已在第 ${parentDepth} 级，不能再建子级`,
      );
    }
  }

  assertSiblingNameAvailable(rows, input.name, input.parentId);
  return { parentId: input.parentId, parent, sortOrder: nextSiblingSortOrder(rows, input.parentId) };
}

export type CategoryUpdatePlan =
  | { changed: false }
  | {
      changed: true;
      nameChanged: boolean;
      nextName: string;
      parentChanged: boolean;
      targetParentId: bigint | null;
      sortOrder: number | undefined;
    };

export function planCategoryUpdate(
  rows: readonly CategoryRow[],
  current: CategoryRow,
  dto: Pick<CategoryUpdateDto, 'name' | 'parentId'>,
): CategoryUpdatePlan {
  const targetParentId =
    dto.parentId !== undefined
      ? dto.parentId != null
        ? toDbId(dto.parentId)
        : null
      : current.parentId;
  const nextName = dto.name !== undefined ? dto.name : current.name;
  const nameChanged = nextName !== current.name;
  const parentChanged = targetParentId !== current.parentId;

  if (!nameChanged && !parentChanged) {
    return { changed: false };
  }

  if (parentChanged && targetParentId != null) {
    const target = rows.find((r) => r.id === targetParentId);
    if (!target) {
      throw new BizException(CATEGORY_PARENT_NOT_FOUND.code, CATEGORY_PARENT_NOT_FOUND.message);
    }

    if (categoryInSubtreeOf(rows, targetParentId, current.id)) {
      throw new BizException(ERR.DICTIONARY.CATEGORY_CYCLE, '不能移动到自己或自己的子分类下');
    }

    const movedDepth =
      categoryDepthOf(rows, targetParentId) + 1 + categorySubtreeDepthOf(rows, current.id);
    if (movedDepth > CATEGORY_MAX_LEVEL) {
      throw new BizException(
        ERR.DICTIONARY.CATEGORY_LEVEL_EXCEEDED,
        `分类最多 ${CATEGORY_MAX_LEVEL} 级，移动后该分支将到第 ${movedDepth} 级`,
      );
    }
  }

  assertSiblingNameAvailable(rows, nextName, targetParentId, current.id);

  return {
    changed: true,
    nameChanged,
    nextName,
    parentChanged,
    targetParentId,
    sortOrder: parentChanged ? nextSiblingSortOrder(rows, targetParentId) : undefined,
  };
}

export function assertNoChildCategories(childCount: number): void {
  if (childCount > 0) {
    throw new BizException(
      ERR.DICTIONARY.CATEGORY_HAS_CHILDREN,
      `该分类下存在 ${childCount} 个子分类，请先删除子分类`,
    );
  }
}

export function assertNotReferencedByProducts(referenced: { id: bigint } | null): void {
  if (referenced) {
    throw new BizException(
      ERR.PRODUCT.IN_USE,
      '该分类已被商品引用，无法删除（可在商品列表按分类筛选查看，停用商品需先取消勾选「隐藏停用商品」）',
    );
  }
}

export function toCategoryNode(r: CategoryRow): CategoryNodeDto {
  return {
    id: toWireId(r.id),
    parentId: toWireIdOrNull(r.parentId),
    name: r.name,
    sortOrder: r.sortOrder,
    version: r.version,
  };
}

export function categoryCreateLogEntry(
  operator: OperationLogActor,
  created: { id: bigint; name: string; sortOrder: number },
  plan: CategoryCreatePlan,
): OperationLogEntry {
  return {
    userId: operator.id,
    username: operator.username,
    module: LOG_MODULES.PRODUCT,
    action: LOG_ACTIONS.CATEGORY_CREATE,
    targetId: created.id,
    targetDesc: `分类 ${created.name}${plan.parent ? `（上级：${plan.parent.name}）` : '（一级）'}`,
    detail: {
      name: created.name,
      parentId: toWireIdOrNull(plan.parentId),
      parentName: plan.parent?.name ?? null,
      sortOrder: created.sortOrder,
    },
  };
}

export function categoryUpdateLogEntry(
  operator: OperationLogActor,
  before: CategoryRow,
  after: { id: bigint; name: string },
  plan: CategoryUpdatePlan & { changed: true },
): OperationLogEntry {
  return {
    userId: operator.id,
    username: operator.username,
    module: LOG_MODULES.PRODUCT,
    action: LOG_ACTIONS.CATEGORY_UPDATE,
    targetId: after.id,
    targetDesc: `分类 ${after.name}`,
    detail: {
      ...(plan.nameChanged ? { nameFrom: before.name, nameTo: after.name } : {}),
      ...(plan.parentChanged
        ? {
            parentMoved: true,
            parentIdFrom: toWireIdOrNull(before.parentId),
            parentIdTo: toWireIdOrNull(plan.targetParentId),
          }
        : {}),
      ...(plan.sortOrder != null && plan.sortOrder !== before.sortOrder
        ? { sortOrderFrom: before.sortOrder, sortOrderTo: plan.sortOrder }
        : {}),
    },
  };
}

export function categoryDeleteLogEntry(
  operator: OperationLogActor,
  before: { id: bigint; name: string; parentId: bigint | null },
  parentName: string | null,
): OperationLogEntry {
  return {
    userId: operator.id,
    username: operator.username,
    module: LOG_MODULES.PRODUCT,
    action: LOG_ACTIONS.CATEGORY_DELETE,
    targetId: before.id,
    targetDesc: `分类 ${before.name}${parentName == null ? '（一级）' : `（上级：${parentName}）`}`,
    detail: {
      name: before.name,
      parentId: toWireIdOrNull(before.parentId),
      parentName,
    },
  };
}
