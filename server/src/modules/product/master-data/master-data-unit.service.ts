import { Injectable } from '@nestjs/common';
import { normalizeForDup } from '../../../common/utils/name-dup.js';
import { toWireId } from '../../../common/utils/wire-id.js';
import { ERR, LOG_ACTIONS, LOG_MODULES, UNIT_STATUS, UNIT_STATUS_NAMES } from '@butler/api-contracts';
import type {
  UnitBatchDeleteResult,
  UnitBatchIdsDto,
  UnitBatchStatusDto,
  UnitBatchStatusResult,
  UnitCreateDto,
  UnitDetailDto,
  UnitDto,
  UnitIdDto,
  UnitListQuery,
  UnitOptionsQuery,
  UnitUpdateDto,
} from '@butler/api-contracts';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { formatDateTime } from '../../../common/utils/date.js';
import { escapeLikePattern } from '../../../common/utils/like-escape.js';
import { refineNameConflict } from './master-data-shared.js';
import { OperationLogService } from '../../system/operation-log.service.js';
import type { JwtUserPayload } from '../../auth/auth.decorators.js';
import { withWriteTx } from '../../../common/crud/write-tx.js';
import { assertCasVersion, requireCasRow, throwVersionConflict, type CasDomain } from '../../../common/crud/cas.js';

const UNIT_CAS: CasDomain = {
  domain: 'unit',
  notFound: { code: ERR.PRODUCT.UNIT_NOT_FOUND, message: '单位不存在或已被删除' },
  conflict: { code: ERR.PRODUCT.UNIT_VERSION_CONFLICT, message: '该单位已被他人修改，请刷新后重试' },
};

type UnitPageRow = {
  id: bigint;
  name: string;
  status: string;
  version: number;
  createdAt: Date;
  total_count: bigint | number;
};

@Injectable()
export class MasterDataUnitService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly opLog: OperationLogService,
  ) {}

  async list(query: UnitListQuery) {
    const conds: Prisma.Sql[] = [];
    if (query.status) conds.push(Prisma.sql`status::text = ${query.status}`);
    if (query.keyword) {
      const pattern = `%${escapeLikePattern(query.keyword)}%`;
      conds.push(Prisma.sql`name ILIKE ${pattern}`);
    }
    const whereSql =
      conds.length > 0 ? Prisma.sql`WHERE ${Prisma.join(conds, ' AND ')}` : Prisma.empty;
    const skip = (query.page - 1) * query.pageSize;
    const rows = await this.prisma.$queryRaw<UnitPageRow[]>(Prisma.sql`
      SELECT id, name, status::text AS status, version, created_at AS "createdAt",
             count(*) OVER() AS total_count
      FROM units ${whereSql} ORDER BY id DESC LIMIT ${query.pageSize} OFFSET ${skip}
    `);
    if (rows.length > 0) {
      return { list: rows.map((r) => this.toDto(r)), total: Number(rows[0]!.total_count) };
    }
    const counted = await this.prisma.$queryRaw<Array<{ total: bigint | number }>>(
      Prisma.sql`SELECT count(*) AS total FROM units ${whereSql}`,
    );
    return { list: [], total: Number(counted[0]?.total ?? 0) };
  }

  async detail(query: UnitDetailDto): Promise<UnitDto> {
    const row = await this.prisma.unit.findUnique({
      where: { id: BigInt(query.id) },
      select: { id: true, name: true, status: true, version: true, createdAt: true },
    });
    if (!row) throw new BizException(ERR.PRODUCT.UNIT_NOT_FOUND, '单位不存在或已被删除');
    return this.toDto(row);
  }

  async create(dto: UnitCreateDto, operator: JwtUserPayload, ip: string) {
    return withWriteTx(
      this.prisma,
      { unique: { code: ERR.PRODUCT.UNIT_EXISTS, message: '单位名称已存在' }, context: 'unitCreate' },
      async (tx) => {
          const row = await tx.unit.create({
            data: { name: dto.name, nameNorm: normalizeForDup(dto.name) },
          });
          await this.opLog.log(
            {
              userId: BigInt(operator.sub),
              username: operator.username,
              module: LOG_MODULES.PRODUCT,
              action: LOG_ACTIONS.UNIT_CREATE,
              targetId: row.id,
              targetDesc: `单位 ${row.name}`,
              ip,
            },
            { tx },
          );
          return this.toDto(row);
      },
    ).catch((e) => refineNameConflict(this.prisma, 'unit', '单位', dto.name, e));
  }

  async update(dto: UnitUpdateDto, operator: JwtUserPayload, ip: string) {

    return withWriteTx(
      this.prisma,
      { unique: { code: ERR.PRODUCT.UNIT_EXISTS, message: '单位名称已存在' }, context: 'unitUpdate' },
      async (tx) => {
          const before = await tx.unit.findUnique({
            where: { id: BigInt(dto.id) },
            select: { id: true, name: true, status: true, version: true, createdAt: true },
          });
          if (!before) {
            throw new BizException(ERR.PRODUCT.UNIT_NOT_FOUND, '单位不存在或已被删除');
          }
          assertCasVersion(before, UNIT_CAS, dto.version);

          const patch = {
            ...(dto.name !== undefined && dto.name !== before.name
              ? { name: dto.name, nameNorm: normalizeForDup(dto.name) }
              : {}),
            ...(dto.status !== undefined && dto.status !== before.status
              ? { status: dto.status }
              : {}),
          };
          const nameChanged = 'name' in patch;
          const statusChanged = 'status' in patch;
          if (!nameChanged && !statusChanged) {
            return this.toDto(before);
          }

          const rows = await tx.unit.updateManyAndReturn({
            where: { id: BigInt(dto.id), version: dto.version },
            data: { ...patch, version: { increment: 1 } },
          });

          const row = await requireCasRow(
            rows[0] ?? null,
            () => tx.unit.findUnique({ where: { id: BigInt(dto.id) }, select: { version: true } }),
            UNIT_CAS,
            dto.version,
          );

          await this.opLog.log(
            {
              userId: BigInt(operator.sub),
              username: operator.username,
              module: LOG_MODULES.PRODUCT,
              action: LOG_ACTIONS.UNIT_UPDATE,
              targetId: row.id,
              targetDesc: `单位 ${row.name}`,
              detail: {

                ...(nameChanged ? { before: before.name, after: row.name } : {}),
                ...(statusChanged
                  ? { statusBefore: before.status, statusAfter: row.status }
                  : {}),
              },
              ip,
            },
            { tx },
          );
          const updated = this.toDto(row);
          return updated;
      },
    ).catch((e) => {

      if (dto.name === undefined) throw e;
      return refineNameConflict(this.prisma, 'unit', '单位', dto.name, e, BigInt(dto.id));
    });
  }

  async delete(dto: UnitIdDto, operator: JwtUserPayload, ip: string) {

    const result = await withWriteTx(
      this.prisma,
      {

        fk: {
          code: ERR.PRODUCT.IN_USE,
          message: '删除瞬间有商品挂上了该单位，本次未删除，请刷新后重试',
        },
        context: 'unitDelete',
      },
      async (tx) => {
          const before = await tx.unit.findUnique({
            where: { id: BigInt(dto.id) },
            select: { name: true, status: true, version: true },
          });

          assertCasVersion(before, UNIT_CAS, dto.version);

          const referenced = await tx.product.findFirst({
            where: { unitId: BigInt(dto.id) },
            select: { id: true },
          });
          if (referenced) {
            throw new BizException(ERR.PRODUCT.IN_USE, '该单位已被商品引用，无法删除');
          }

          const deleted = await tx.unit.deleteMany({
            where: { id: BigInt(dto.id), version: dto.version },
          });
          if (deleted.count === 0) return { count: 0 };
          await this.opLog.log(
            {
              userId: BigInt(operator.sub),
              username: operator.username,
              module: LOG_MODULES.PRODUCT,
              action: LOG_ACTIONS.UNIT_DELETE,
              targetId: BigInt(dto.id),
              targetDesc: `单位 ${before.name}`,

              detail: { name: before.name, status: before.status },
              ip,
            },
            { tx },
          );

          return { count: deleted.count };
      },
    );
    if (result.count === 0) {
      const still = await this.prisma.unit.findUnique({
        where: { id: BigInt(dto.id) },
        select: { version: true },
      });
      if (!still) throw new BizException(ERR.PRODUCT.UNIT_NOT_FOUND, '单位不存在或已被删除');
      if (still.version === dto.version) {
        throw new BizException(ERR.SYSTEM.DATA_CONFLICT, '删除未生效，请稍后重试');
      }
      throwVersionConflict({
        domain: UNIT_CAS.domain,
        code: UNIT_CAS.conflict.code,
        message: UNIT_CAS.conflict.message,
        currentVersion: still.version,
        expectedVersion: dto.version,
      });
    }
    return { success: true as const };
  }

  async batchStatus(
    dto: UnitBatchStatusDto,
    operator: JwtUserPayload,
    ip: string,
  ): Promise<UnitBatchStatusResult> {
    const ids = dto.ids.map((n) => BigInt(n));
    return withWriteTx(this.prisma, { context: 'unitBatchStatus' }, async (tx) => {

          const rows = await tx.unit.updateManyAndReturn({
            where: { id: { in: ids }, status: { not: dto.status } },
            data: { status: dto.status, version: { increment: 1 } },
            select: { id: true },
          });
          const changedIds = rows.map((r) => toWireId(r.id));
          const changedSet = new Set(changedIds);

          const rest = dto.ids.filter((id) => !changedSet.has(id));
          const existing =
            rest.length > 0
              ? await tx.unit.findMany({
                  where: { id: { in: rest.map((n) => BigInt(n)) } },
                  select: { id: true },
                })
              : [];
          const existingSet = new Set(existing.map((r) => toWireId(r.id)));
          const skipped: UnitBatchStatusResult['skipped'] = rest.map((id) => ({
            id,
            reason: existingSet.has(id) ? 'already' : 'missing',
          }));
          await this.opLog.log(
            {
              userId: BigInt(operator.sub),
              username: operator.username,
              module: LOG_MODULES.PRODUCT,
              action: LOG_ACTIONS.UNIT_BATCH_STATUS,
              targetDesc: `单位批量${UNIT_STATUS_NAMES[dto.status]}（${changedIds.length} 个）`,
              detail: {
                count: changedIds.length,
                status: dto.status,
                ids: changedIds,
                skipped: skipped.length,
              },
              ip,
            },
            { tx },
          );
          const result: UnitBatchStatusResult = { updated: changedIds.length, skipped };
          return result;
      },
    );
  }

  async batchDelete(
    dto: UnitBatchIdsDto,
    operator: JwtUserPayload,
    ip: string,
  ): Promise<UnitBatchDeleteResult> {
    const ids = dto.ids.map((id) => BigInt(id));
    const units = await this.prisma.unit.findMany({
      where: { id: { in: ids } },
      select: { id: true, name: true },
    });
    const nameOf = new Map(units.map((u) => [String(u.id), u.name]));

    const referenced = await this.prisma.product.groupBy({
      by: ['unitId'],
      where: { unitId: { in: ids } },
      _count: { _all: true },
    });
    const referencedIds = new Set(referenced.map((r) => String(r.unitId)));

    const skipped: UnitBatchDeleteResult['skipped'] = [];
    const deletable: bigint[] = [];
    for (const id of dto.ids) {
      const name = nameOf.get(String(id));
      if (name === undefined) {

        skipped.push({ id, name: `#${id}`, reason: '不存在或已被删除' });
        continue;
      }
      if (referencedIds.has(String(id))) {
        skipped.push({ id, name, reason: '已被商品引用' });
        continue;
      }
      deletable.push(BigInt(id));
    }

    const attempted = dto.ids.length;
    let deleted = 0;
    let finalSkipped = skipped;

    if (deletable.length > 0) {

      const outcome = await withWriteTx(
        this.prisma,
        {
          fk: {
            code: ERR.PRODUCT.IN_USE,
            message: '删除瞬间有商品挂上了引用，本次未删除任何单位，请刷新后重试',
          },
          context: 'unitBatchDelete',
        },
        async (tx) => {
            const idList = Prisma.join(deletable.map((id) => Prisma.sql`${id}::bigint`));
            const locked = await tx.$queryRaw<Array<{ id: bigint; name: string }>>`
              SELECT id, name FROM units WHERE id IN (${idList}) ORDER BY id FOR UPDATE
            `;
            const alive = new Set(locked.map((r) => String(r.id)));
            const vanished = deletable.filter((id) => !alive.has(String(id)));
            const lockedIds = locked.map((r) => r.id);
            const refRows = lockedIds.length
              ? await tx.product.groupBy({
                  by: ['unitId'],
                  where: { unitId: { in: lockedIds } },
                  _count: { _all: true },
                })
              : [];
            const refSet = new Set(refRows.map((r) => String(r.unitId)));
            const removable = locked.filter((r) => !refSet.has(String(r.id)));
            const refSkipped = locked
              .filter((r) => refSet.has(String(r.id)))
              .map((r) => ({ id: toWireId(r.id), name: r.name, reason: '已被商品引用' }));
            const allSkipped = [
              ...skipped,
              ...vanished.map((id) => ({ id: Number(id), name: `#${id}`, reason: '不存在或已被删除' })),
              ...refSkipped,
            ];
            let count = 0;
            if (removable.length > 0) {
              const result = await tx.unit.deleteMany({ where: { id: { in: removable.map((r) => r.id) } } });
              count = result.count;
            }

            await this.opLog.log(
              {
                userId: BigInt(operator.sub),
                username: operator.username,
                module: LOG_MODULES.PRODUCT,
                action: LOG_ACTIONS.UNIT_BATCH_DELETE,
                targetDesc: `单位批量删除（${count} 个，跳过 ${allSkipped.length} 个）`,
                detail: {
                  attempted,
                  deleted: count,
                  candidates: removable.map((r) => ({ id: toWireId(r.id), name: r.name })),
                  skipped: allSkipped,
                },
                ip,
              },
              { tx },
            );
            const result: UnitBatchDeleteResult = { deleted: count, skipped: allSkipped };
            return result;
        },
      );
      deleted = outcome.deleted;
      finalSkipped = outcome.skipped;
    } else {

      await withWriteTx(this.prisma, { context: 'unitBatchDeleteEmpty' }, async (tx) => {
        await this.opLog.log(
          {
            userId: BigInt(operator.sub),
            username: operator.username,
            module: LOG_MODULES.PRODUCT,
            action: LOG_ACTIONS.UNIT_BATCH_DELETE,
            targetDesc: `单位批量删除（0 个，跳过 ${skipped.length} 个）`,
            detail: { attempted, deleted: 0, candidates: [], skipped },
            ip,
          },
          { tx },
        );
      });
    }

    return { deleted, skipped: finalSkipped };
  }

  async options(query: UnitOptionsQuery) {
    const and: Prisma.UnitWhereInput[] = [];
    if (!query.includeDisabled) {
      const statusOr: Prisma.UnitWhereInput[] = [{ status: UNIT_STATUS.ENABLED }];
      if (query.selectedIds?.length) {
        statusOr.push({ id: { in: query.selectedIds.map((v) => BigInt(v)) } });
      }
      and.push({ OR: statusOr });
    }
    const rows = await this.prisma.unit.findMany({
      where: and.length > 0 ? { AND: and } : {},
      orderBy: { id: 'asc' },
      select: { id: true, name: true, status: true },
    });
    return {
      list: rows.map((r) => ({
        id: toWireId(r.id),
        name: r.name,
        status: r.status as UnitDto['status'],
      })),
    };
  }

  private toDto(r: {
    id: bigint;
    name: string;
    status: string;
    version: number;
    createdAt: Date;
  }): UnitDto {
    return {
      id: toWireId(r.id),
      name: r.name,
      status: r.status as UnitDto['status'],
      version: r.version,
      createdAt: formatDateTime(r.createdAt),
    };
  }
}
