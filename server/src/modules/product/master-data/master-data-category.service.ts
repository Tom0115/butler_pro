import { Injectable } from '@nestjs/common';
import {
  CATEGORY_MAX_LEVEL,
  CATEGORY_SORT_ORDER_MAX,
  ERR,
  LOG_ACTIONS,
  LOG_MODULES,
} from '@butler/api-contracts';
import { normalizeForDup } from '../../../common/utils/name-dup.js';
import { toWireId } from '../../../common/utils/wire-id.js';
import type {
  CategoryIdDto,
  CategoryNode,
  CategorySaveDto,
  CategorySortDto,
  CategoryUpdateDto,
} from '@butler/api-contracts';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { logger } from '../../../common/logger';
import { guardDb } from '../../../common/prisma/guard-db.js';
import { OperationLogService } from '../../system/operation-log.service.js';
import type { JwtUserPayload } from '../../auth/auth.decorators.js';
import {
  categoryDepthOf,
  categoryInSubtreeOf,
  categorySubtreeDepthOf,
  maxSiblingSortOrder,
} from '../../../common/utils/category-descendants.js';
import { businessTxOptions } from '../../../common/db/statement-budget.js';
import { withWriteTx } from '../../../common/crud/write-tx.js';
import { assertCasVersion, requireCasRow, throwVersionConflict, type CasDomain } from '../../../common/crud/cas.js';

const CATEGORY_STRUCTURE_LOCK = 83001n;

const CATEGORY_LOCK_WAIT = '5s';

const CATEGORY_NAME_DUPLICATED = {
  code: ERR.PRODUCT.NAME_DUPLICATED,
  message: '同级下已存在同名分类',
} as const;

type CategoryRow = {
  id: bigint;
  parentId: bigint | null;
  name: string;
  sortOrder: number;
  version: number;
};

const CATEGORY_ROWS_WARN = 2_000;
const CATEGORY_ROWS_MAX = 5_000;
let categoryRowsWarned = false;

const CATEGORY_CAS: CasDomain = {
  domain: 'category',
  notFound: { code: ERR.PRODUCT.CATEGORY_NOT_FOUND, message: '分类不存在或已被删除' },
  conflict: { code: ERR.PRODUCT.CATEGORY_VERSION_CONFLICT, message: '该分类已被他人修改，请刷新后重试' },
};

@Injectable()
export class MasterDataCategoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly opLog: OperationLogService,
  ) {}

  async tree(): Promise<{ list: CategoryNode[] }> {
    const all = await this.prisma.category.findMany({

      select: { id: true, parentId: true, name: true, sortOrder: true, version: true },
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
    });
    return { list: all.map((r) => this.toNode(r)) };
  }

  async create(dto: CategorySaveDto, operator: JwtUserPayload, ip: string) {
    const parentId = dto.parentId != null ? BigInt(dto.parentId) : null;
    const node = await guardDb(
      () =>
        this.withStructureLock(async (tx) => {
          const rows = await this.loadRows(tx);
          const parent = parentId != null ? rows.find((r) => r.id === parentId) : undefined;
          if (parentId != null && !parent) {
            throw new BizException(ERR.PRODUCT.CATEGORY_NOT_FOUND, '上级分类不存在');
          }

          if (parent) {
            const parentDepth = categoryDepthOf(rows, parent.id);
            if (parentDepth + 1 > CATEGORY_MAX_LEVEL) {
              throw new BizException(
                ERR.PRODUCT.CATEGORY_LEVEL_EXCEEDED,
                `分类最多 ${CATEGORY_MAX_LEVEL} 级，该上级已在第 ${parentDepth} 级，不能再建子级`,
              );
            }
          }
          this.assertSiblingNameAvailable(rows, dto.name, parentId);

          const { sortOrder, renumbered } = await this.nextSiblingSortOrder(tx, rows, parentId);
          const created = await tx.category.create({
            data: { name: dto.name, nameNorm: normalizeForDup(dto.name), parentId, sortOrder },
          });

          await this.opLog.log(
            {
              userId: BigInt(operator.sub),
              username: operator.username,
              module: LOG_MODULES.PRODUCT,
              action: LOG_ACTIONS.CATEGORY_CREATE,
              targetId: created.id,
              targetDesc: `分类 ${created.name}${parentId != null ? `（上级：${parent?.name ?? ''}）` : '（一级）'}`,

              detail: {
                parentId: parentId != null ? Number(parentId) : null,
                parentName: parent?.name ?? null,
                sortOrder: created.sortOrder,
                ...(renumbered > 0 ? { renumbered } : {}),
              },
              ip,
            },
            { tx },
          );
          const node = this.toNode(created);
          return node;
        }),
      {
        unique: CATEGORY_NAME_DUPLICATED,

        fk: { code: ERR.PRODUCT.CATEGORY_NOT_FOUND, message: '上级分类不存在' },
        context: 'categoryCreate',
      },
    );
    return node;
  }

  async update(dto: CategoryUpdateDto, operator: JwtUserPayload, ip: string) {
    const id = BigInt(dto.id);
    const nameProvided = dto.name !== undefined;
    const parentProvided = dto.parentId !== undefined;
    const node = await guardDb(
      () =>
        this.withStructureLock(async (tx) => {
          const rows = await this.loadRows(tx);
          const before = rows.find((r) => r.id === id);
          if (!before) {
            throw new BizException(ERR.PRODUCT.CATEGORY_NOT_FOUND, '分类不存在或已被删除');
          }
          assertCasVersion(before, CATEGORY_CAS, dto.version);

          const targetParentId = parentProvided
            ? dto.parentId != null
              ? BigInt(dto.parentId)
              : null
            : before.parentId;
          const nameChanged = nameProvided && before.name !== dto.name;
          const parentChanged = targetParentId !== before.parentId;

          if (!nameChanged && !parentChanged) {
            return this.toNode(before);
          }

          if (parentChanged && targetParentId != null) {
            const target = rows.find((r) => r.id === targetParentId);
            if (!target) {
              throw new BizException(ERR.PRODUCT.CATEGORY_NOT_FOUND, '上级分类不存在');
            }

            if (categoryInSubtreeOf(rows, targetParentId, id)) {
              throw new BizException(
                ERR.PRODUCT.CATEGORY_CYCLE,
                '不能移动到自己或自己的子分类下',
              );
            }

            const movedDepth =
              categoryDepthOf(rows, targetParentId) + 1 + categorySubtreeDepthOf(rows, id);
            if (movedDepth > CATEGORY_MAX_LEVEL) {
              throw new BizException(
                ERR.PRODUCT.CATEGORY_LEVEL_EXCEEDED,
                `分类最多 ${CATEGORY_MAX_LEVEL} 级，移动后该分支将到第 ${movedDepth} 级`,
              );
            }
          }
          const resultingName = nameChanged ? (dto.name as string) : before.name;
          this.assertSiblingNameAvailable(rows, resultingName, targetParentId, id);

          let sortOrder: number | undefined;
          let renumbered = 0;
          if (parentChanged) {
            ({ sortOrder, renumbered } = await this.nextSiblingSortOrder(tx, rows, targetParentId));
          }

          const updated = await tx.category.updateManyAndReturn({
            where: { id, version: dto.version },
            data: {

              ...(nameChanged
                ? { name: dto.name as string, nameNorm: normalizeForDup(dto.name as string) }
                : {}),
              ...(sortOrder != null ? { sortOrder } : {}),
              ...(parentChanged ? { parentId: targetParentId } : {}),
              version: { increment: 1 },
            },
          });

          const row = await requireCasRow(
            updated[0] ?? null,
            () => tx.category.findUnique({ where: { id }, select: { version: true } }),
            CATEGORY_CAS,
            dto.version,
          );

          await this.opLog.log(
            {
              userId: BigInt(operator.sub),
              username: operator.username,
              module: LOG_MODULES.PRODUCT,
              action: LOG_ACTIONS.CATEGORY_UPDATE,
              targetId: row.id,
              targetDesc: `分类 ${row.name}`,
              detail: {
                ...(nameChanged ? { nameFrom: before.name, nameTo: row.name } : {}),
                ...(parentChanged
                  ? {
                      parentMoved: true,
                      parentIdFrom: before.parentId != null ? Number(before.parentId) : null,
                      parentIdTo: targetParentId != null ? Number(targetParentId) : null,
                    }
                  : {}),

                ...(sortOrder != null && sortOrder !== before.sortOrder
                  ? { sortOrderFrom: before.sortOrder, sortOrderTo: sortOrder }
                  : {}),
                ...(renumbered > 0 ? { renumbered } : {}),
              },
              ip,
            },
            { tx },
          );
          const node = this.toNode(row);
          return node;
        }),
      {
        unique: CATEGORY_NAME_DUPLICATED,
        notFound: { code: ERR.PRODUCT.CATEGORY_NOT_FOUND, message: '分类不存在或已被删除' },

        fk: { code: ERR.PRODUCT.CATEGORY_NOT_FOUND, message: '上级分类不存在' },
        context: 'categoryUpdate',
      },
    );
    return node;
  }

  async sort(dto: CategorySortDto, operator: JwtUserPayload, ip: string) {
    const ids = dto.ids.map((n) => BigInt(n));
    const expectedParent = dto.parentId == null ? null : BigInt(dto.parentId);
    const sameParent = (p: bigint | null) => (p == null ? expectedParent === null : p === expectedParent);

    const result = await guardDb(
      () =>
        this.withStructureLock(async (tx) => {

          const rows = await tx.category.findMany({
            where: { id: { in: ids } },
            select: { id: true, parentId: true, name: true },
          });

          const parent =
            expectedParent == null
              ? null
              : await tx.category.findUnique({
                  where: { id: expectedParent },
                  select: { name: true },
                });

          const total = await tx.category.count({ where: { parentId: expectedParent } });

          if (rows.some((r) => !sameParent(r.parentId))) {
            throw new BizException(
              ERR.PRODUCT.CATEGORY_STRUCTURE_CHANGED,
              '排序列表包含其他上级的分类，请刷新后重试',
            );
          }
          if (rows.length !== ids.length || total !== ids.length) {
            throw new BizException(
              ERR.PRODUCT.CATEGORY_STRUCTURE_CHANGED,
              '分类结构已变化，请刷新后重试',
            );
          }
          const nameById = new Map(rows.map((r) => [r.id, r.name]));

          const affected = await this.writeSortOrders(tx, expectedParent, ids);

          if (affected !== ids.length) {
            throw new BizException(
              ERR.PRODUCT.CATEGORY_STRUCTURE_CHANGED,
              '分类结构已变化，请刷新后重试',
            );
          }
          const items = ids.map((id) => ({ id: Number(id), name: nameById.get(id) ?? '' }));

          await this.opLog.log(
            {
              userId: BigInt(operator.sub),
              username: operator.username,
              module: LOG_MODULES.PRODUCT,
              action: LOG_ACTIONS.CATEGORY_SORT,

              targetId: expectedParent,

              targetDesc:
                parent?.name == null
                  ? `一级分类排序（${ids.length} 项）`
                  : `分类排序（${parent.name}，${ids.length} 项）`,

              detail: { parentId: dto.parentId, parentName: parent?.name ?? null, items },
              ip,
            },
            { tx },
          );
          return { success: true as const };
        }),
      {

        notFound: {
          code: ERR.PRODUCT.CATEGORY_STRUCTURE_CHANGED,
          message: '分类结构已变化，请刷新后重试',
        },
        context: 'categorySort',
      },
    );
    return result;
  }

  async delete(dto: CategoryIdDto, operator: JwtUserPayload, ip: string) {
    const categoryId = BigInt(dto.id);
    await guardDb(
      () =>
        this.withStructureLock(async (tx) => {

          const before = await tx.category.findUnique({
            where: { id: categoryId },
            select: {
              name: true,
              parentId: true,
              version: true,
              parent: { select: { name: true } },
            },
          });
          assertCasVersion(before, CATEGORY_CAS, dto.version);

          const childCount = await tx.category.count({ where: { parentId: categoryId } });
          if (childCount > 0) {
            throw new BizException(
              ERR.PRODUCT.CATEGORY_HAS_CHILDREN,
              `该分类下存在 ${childCount} 个子分类，请先删除子分类`,
            );
          }

          const referenced = await tx.product.findFirst({
            where: { categoryId },
            select: { id: true },
          });
          if (referenced) {
            throw new BizException(
              ERR.PRODUCT.IN_USE,
              '该分类已被商品引用，无法删除（可在商品列表按分类筛选查看，停用商品需先取消勾选「隐藏停用商品」）',
            );
          }

          const result = await tx.category.deleteMany({
            where: { id: categoryId, version: dto.version },
          });

          if (result.count === 0) {
            const still = await tx.category.findUnique({
              where: { id: categoryId },
              select: { version: true },
            });
            if (!still) {
              throw new BizException(ERR.PRODUCT.CATEGORY_NOT_FOUND, '分类不存在或已被删除');
            }
            if (still.version === dto.version) {
              throw new BizException(ERR.SYSTEM.DATA_CONFLICT, '删除未生效，请稍后重试');
            }
            throwVersionConflict({
              domain: CATEGORY_CAS.domain,
              code: CATEGORY_CAS.conflict.code,
              message: CATEGORY_CAS.conflict.message,
              currentVersion: still.version,
              expectedVersion: dto.version,
            });
          }

          await this.opLog.log(
            {
              userId: BigInt(operator.sub),
              username: operator.username,
              module: LOG_MODULES.PRODUCT,
              action: LOG_ACTIONS.CATEGORY_DELETE,
              targetId: categoryId,
              targetDesc: `分类 ${before.name}${before.parent?.name == null ? '（一级）' : `（上级：${before.parent.name}）`}`,

              detail: {
                parentId: before.parentId == null ? null : Number(before.parentId),
                parentName: before.parent?.name ?? null,
              },
              ip,
            },
            { tx },
          );
          return { success: true as const };
        }),
      {

        fk: {
          code: ERR.PRODUCT.IN_USE,
          message: '删除瞬间有商品挂上了该分类，本次未删除，请刷新后重试',
        },
        context: 'categoryDelete',
      },
    );
    return { success: true as const };
  }

  private async withStructureLock<T>(
    fn: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {

    const budget = businessTxOptions();
    return withWriteTx(
      this.prisma,
      {
        context: 'categoryStructure',
        txOptions: {
          maxWait: Math.max(3_000, budget.maxWait),
          timeout: Math.max(10_000, budget.timeout),
        },
      },
      async (tx) => {

        await tx.$executeRaw`SELECT set_config('lock_timeout', ${CATEGORY_LOCK_WAIT}, true)`;

        await tx.$executeRaw`SELECT pg_advisory_xact_lock(${CATEGORY_STRUCTURE_LOCK})`;
        return fn(tx);
      },
    );
  }

  private async loadRows(tx: Prisma.TransactionClient): Promise<CategoryRow[]> {
    const total = await tx.category.count();
    if (total > CATEGORY_ROWS_MAX) {
      throw new BizException(
        ERR.PRODUCT.CATEGORY_CAPACITY_EXCEEDED,
        `分类总数超过 ${CATEGORY_ROWS_MAX}，暂不支持新增/移动分类；请先删除无用分类后再试`,
      );
    }
    const rows = await tx.category.findMany({
      select: { id: true, parentId: true, name: true, sortOrder: true, version: true },
    });

    if (rows.length > CATEGORY_ROWS_WARN && !categoryRowsWarned) {
      categoryRowsWarned = true;
      logger.warn('分类全表快照超过容量契约，结构写持锁时间会随行数增长', {
        rows: rows.length,
        threshold: CATEGORY_ROWS_WARN,
      });
    }
    return rows;
  }

  private async nextSiblingSortOrder(
    tx: Prisma.TransactionClient,
    rows: readonly CategoryRow[],
    parentId: bigint | null,
  ): Promise<{ sortOrder: number; renumbered: number }> {
    const next = (maxSiblingSortOrder(rows, parentId) ?? 0) + 1;
    if (next <= CATEGORY_SORT_ORDER_MAX) return { sortOrder: next, renumbered: 0 };
    const siblings = rows
      .filter((r) => r.parentId === parentId)
      .sort((a, b) => a.sortOrder - b.sortOrder || (a.id < b.id ? -1 : 1));
    const affected = await this.writeSortOrders(
      tx,
      parentId,
      siblings.map((r) => r.id),
    );
    if (affected !== siblings.length) {
      throw new BizException(ERR.PRODUCT.CATEGORY_STRUCTURE_CHANGED, '分类结构已变化，请刷新后重试');
    }
    return { sortOrder: siblings.length + 1, renumbered: siblings.length };
  }

  private async writeSortOrders(
    tx: Prisma.TransactionClient,
    parentId: bigint | null,
    ids: bigint[],
  ): Promise<number> {

    if (ids.length === 0) {
      throw new BizException(
        ERR.PRODUCT.CATEGORY_STRUCTURE_CHANGED,
        '排序列表不能为空，请刷新后重试',
      );
    }
    const tempValues = Prisma.join(ids.map((id, i) => Prisma.sql`(${id}::bigint, ${-(i + 1)}::int)`));
    const finalValues = Prisma.join(ids.map((id, i) => Prisma.sql`(${id}::bigint, ${i + 1}::int)`));
    await tx.$executeRaw(
      Prisma.sql`UPDATE "categories" AS c SET "sort_order" = v.ord FROM (VALUES ${tempValues}) AS v(id, ord) WHERE c."id" = v.id AND c."parent_id" IS NOT DISTINCT FROM ${parentId}::bigint`,
    );
    return tx.$executeRaw(
      Prisma.sql`UPDATE "categories" AS c SET "sort_order" = v.ord FROM (VALUES ${finalValues}) AS v(id, ord) WHERE c."id" = v.id AND c."parent_id" IS NOT DISTINCT FROM ${parentId}::bigint`,
    );
  }

  private assertSiblingNameAvailable(
    rows: readonly CategoryRow[],
    name: string,
    parentId: bigint | null,
    excludeId?: bigint,
  ): void {
    const key = normalizeForDup(name);
    const dup = rows.some(
      (r) =>
        r.parentId === parentId &&
        r.id !== excludeId &&
        normalizeForDup(r.name) === key,
    );
    if (dup) {
      throw new BizException(CATEGORY_NAME_DUPLICATED.code, CATEGORY_NAME_DUPLICATED.message);
    }
  }

  private toNode(r: CategoryRow): CategoryNode {
    return {
      id: toWireId(r.id),
      parentId: r.parentId != null ? Number(r.parentId) : null,
      name: r.name,
      sortOrder: r.sortOrder,
      version: r.version,
    };
  }
}
