import { Injectable } from '@nestjs/common';
import {
  normalizeForDup,
  type CategoryDeleteDto,
  type CategoryNodeDto,
  type CategorySaveDto,
  type CategoryUpdateDto,
} from '@butler/api-contracts';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { OperationLogService } from '../../system/operation-log.service.js';
import type { AuthUser } from '../../auth/auth.decorators.js';
import { withWriteTx, type WriteTxOptions } from '../../../common/db/write-tx.js';
import { casDelete, casExpect, casWrite } from '../../../common/crud/cas.js';
import { toDbId } from '../../../common/utils/wire-id.js';
import {
  assertNoChildCategories,
  assertNotReferencedByProducts,
  assertRowsWithinCapacity,
  CATEGORY_CAS,
  CATEGORY_DELETE_FK_IN_USE,
  CATEGORY_NAME_DUPLICATED,
  CATEGORY_NOT_FOUND,
  CATEGORY_PARENT_NOT_FOUND,
  CATEGORY_ROW_SELECT,
  categoryCreateLogEntry,
  categoryDeleteLogEntry,
  categoryUpdateLogEntry,
  planCategoryCreate,
  planCategoryUpdate,
  toCategoryNode,
  type CategoryRow,
} from './category-plan.js';

export const CATEGORY_STRUCTURE_LOCK = 83001n;

export const CATEGORY_LOCK_WAIT = '5s';

@Injectable()
export class CategoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly opLog: OperationLogService,
  ) {}

  async tree(): Promise<{ list: CategoryNodeDto[] }> {
    const all = await this.prisma.category.findMany({
      select: CATEGORY_ROW_SELECT,
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
    });
    return { list: all.map((r) => toCategoryNode(r)) };
  }

  async create(dto: CategorySaveDto, operator: AuthUser): Promise<CategoryNodeDto> {
    const parentId = dto.parentId != null ? toDbId(dto.parentId) : null;
    return this.withStructureLock(
      {
        unique: CATEGORY_NAME_DUPLICATED,
        fk: CATEGORY_PARENT_NOT_FOUND,
        context: 'categoryCreate',
      },
      async (tx) => {
        const rows = await this.loadRows(tx);
        const plan = planCategoryCreate(rows, { name: dto.name, parentId });
        const created = await tx.category.create({
          data: {
            name: dto.name,
            nameNorm: normalizeForDup(dto.name),
            parentId: plan.parentId,
            sortOrder: plan.sortOrder,
          },
        });
        await this.opLog.log(categoryCreateLogEntry(operator, created, plan), { tx });
        return toCategoryNode(created);
      },
    );
  }

  async update(dto: CategoryUpdateDto, operator: AuthUser): Promise<CategoryNodeDto> {
    const id = toDbId(dto.id);
    return this.withStructureLock(
      {
        unique: CATEGORY_NAME_DUPLICATED,
        notFound: CATEGORY_NOT_FOUND,
        fk: CATEGORY_PARENT_NOT_FOUND,
        context: 'categoryUpdate',
      },
      async (tx) => {
        const rows = await this.loadRows(tx);
        const before = rows.find((r) => r.id === id) ?? null;
        casExpect(before, CATEGORY_CAS, dto.version);

        const plan = planCategoryUpdate(rows, before, dto);
        if (!plan.changed) {
          return toCategoryNode(before);
        }

        const row = await casWrite({
          domain: CATEGORY_CAS,
          expectedVersion: dto.version,
          execute: () =>
            tx.category.updateManyAndReturn({
              where: { id, version: dto.version },
              data: {
                ...(plan.nameChanged
                  ? { name: plan.nextName, nameNorm: normalizeForDup(plan.nextName) }
                  : {}),
                ...(plan.sortOrder != null ? { sortOrder: plan.sortOrder } : {}),
                ...(plan.parentChanged ? { parentId: plan.targetParentId } : {}),
                version: { increment: 1 },
              },
            }),
          reloadVersion: () =>
            tx.category.findUnique({ where: { id }, select: { version: true } }),
        });

        await this.opLog.log(categoryUpdateLogEntry(operator, before, row, plan), { tx });
        return toCategoryNode(row);
      },
    );
  }

  async delete(dto: CategoryDeleteDto, operator: AuthUser): Promise<{ success: true }> {
    const categoryId = toDbId(dto.id);
    await this.withStructureLock(
      {
        fk: CATEGORY_DELETE_FK_IN_USE,
        context: 'categoryDelete',
      },
      async (tx) => {
        const before = await tx.category.findUnique({
          where: { id: categoryId },
          select: {
            name: true,
            parentId: true,
            version: true,
            parent: { select: { name: true } },
          },
        });
        casExpect(before, CATEGORY_CAS, dto.version);

        const childCount = await tx.category.count({ where: { parentId: categoryId } });
        assertNoChildCategories(childCount);

        const referenced = await tx.product.findFirst({
          where: { categoryId },
          select: { id: true },
        });
        assertNotReferencedByProducts(referenced);

        const result = await tx.category.deleteMany({
          where: { id: categoryId, version: dto.version },
        });

        await casDelete({
          count: result.count,
          domain: CATEGORY_CAS,
          expectedVersion: dto.version,
          reloadVersion: () =>
            tx.category.findUnique({ where: { id: categoryId }, select: { version: true } }),
        });

        await this.opLog.log(
          categoryDeleteLogEntry(
            operator,
            { id: categoryId, name: before.name, parentId: before.parentId },
            before.parent?.name ?? null,
          ),
          { tx },
        );
        return { success: true as const };
      },
    );
    return { success: true as const };
  }

  private withStructureLock<T>(
    opts: WriteTxOptions,
    fn: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    return withWriteTx(this.prisma, opts, async (tx) => {
      await tx.$executeRaw`SELECT set_config('lock_timeout', ${CATEGORY_LOCK_WAIT}, true)`;

      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${CATEGORY_STRUCTURE_LOCK})`;
      return fn(tx);
    });
  }

  private async loadRows(tx: Prisma.TransactionClient): Promise<CategoryRow[]> {
    const rows = await tx.category.findMany({ select: CATEGORY_ROW_SELECT });
    assertRowsWithinCapacity(rows);
    return rows;
  }
}
