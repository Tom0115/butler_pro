import { Injectable } from '@nestjs/common';
import { normalizeForDup } from '../../../common/utils/name-dup.js';
import { toWireId } from '../../../common/utils/wire-id.js';
import { BRAND_STATUS, BRAND_STATUS_NAMES, ERR, LOG_ACTIONS, LOG_MODULES } from '@butler/api-contracts';
import type {
  BrandBatchDeleteResult,
  BrandBatchIdsDto,
  BrandBatchStatusDto,
  BrandBatchStatusResult,
  BrandDto,
  BrandDetailDto,
  BrandEnsureDto,
  BrandEnsureResult,
  BrandIdDto,
  BrandListQuery,
  BrandOptionsQuery,
  BrandSaveDto,
  BrandUpdateDto,
} from '@butler/api-contracts';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { withWriteTx } from '../../../common/crud/write-tx.js';
import { assertCasVersion, requireCasRow, throwVersionConflict, type CasDomain } from '../../../common/crud/cas.js';
import { isPrismaKnownError, PRISMA_CODES } from '../../../common/prisma/prisma-codes.js';
import { formatDateTime } from '../../../common/utils/date.js';
import { escapeLikePattern } from '../../../common/utils/like-escape.js';
import { buildBrandSearchText } from '../../../common/utils/search-text.js';
import { OperationLogService } from '../../system/operation-log.service.js';
import type { JwtUserPayload } from '../../auth/auth.decorators.js';
import {
  disabledMessage,
  findMasterDataByName,
  refineNameConflict,
} from './master-data-shared.js';
import type { ArchiveNameConflictDetails } from './master-data-shared.js';

export function brandKeywordWhere(keyword?: string) {
  const term = keyword?.trim().toLowerCase();
  if (!term) return {};
  const escaped = escapeLikePattern(term);
  return {
    OR: [
      { searchToken: { contains: escaped } },
      { name: { contains: escaped, mode: 'insensitive' as const } },
    ],
  };
}

const BRAND_CAS: CasDomain = {
  domain: 'brand',
  notFound: { code: ERR.PRODUCT.BRAND_NOT_FOUND, message: '品牌不存在或已被删除' },
  conflict: { code: ERR.PRODUCT.BRAND_VERSION_CONFLICT, message: '该品牌已被他人修改，请刷新后重试' },
};

type BrandPageRow = {
  id: bigint;
  name: string;
  status: string;
  remark: string | null;
  createdAt: Date;
  version: number;
  total_count: bigint | number;
};

@Injectable()
export class MasterDataBrandService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly opLog: OperationLogService,
  ) {}

  async list(query: BrandListQuery) {
    const conds: Prisma.Sql[] = [];
    if (query.status) conds.push(Prisma.sql`status::text = ${query.status}`);
    if (query.keyword) {
      const pattern = `%${escapeLikePattern(query.keyword.toLowerCase())}%`;
      conds.push(Prisma.sql`(search_token LIKE ${pattern} OR name ILIKE ${pattern})`);
    }
    const whereSql =
      conds.length > 0 ? Prisma.sql`WHERE ${Prisma.join(conds, ' AND ')}` : Prisma.empty;
    const skip = (query.page - 1) * query.pageSize;
    const rows = await this.prisma.$queryRaw<BrandPageRow[]>(Prisma.sql`
      SELECT id, name, status::text AS status, remark, created_at AS "createdAt", version,
             count(*) OVER() AS total_count
      FROM brands ${whereSql} ORDER BY id DESC LIMIT ${query.pageSize} OFFSET ${skip}
    `);
    if (rows.length > 0) {
      return { list: rows.map((r) => this.toDto(r)), total: Number(rows[0]!.total_count) };
    }
    const counted = await this.prisma.$queryRaw<Array<{ total: bigint | number }>>(
      Prisma.sql`SELECT count(*) AS total FROM brands ${whereSql}`,
    );
    return { list: [], total: Number(counted[0]?.total ?? 0) };
  }

  async detail(query: BrandDetailDto): Promise<BrandDto> {
    const row = await this.prisma.brand.findUnique({
      where: { id: BigInt(query.id) },
      select: { id: true, name: true, status: true, remark: true, createdAt: true, version: true },
    });
    if (!row) throw new BizException(ERR.PRODUCT.BRAND_NOT_FOUND, '品牌不存在或已被删除');
    return this.toDto(row);
  }

  async create(dto: BrandSaveDto, operator: JwtUserPayload, ip: string) {
    return withWriteTx(
      this.prisma,
      { unique: { code: ERR.PRODUCT.BRAND_EXISTS, message: '品牌名称已存在' }, context: 'brandCreate' },
      async (tx) => {
          const row = await tx.brand.create({
            data: {
              name: dto.name,
              nameNorm: normalizeForDup(dto.name),
              searchToken: buildBrandSearchText(dto.name),
              remark: dto.remark ?? null,
              creatorId: BigInt(operator.sub),
            },
          });
          await this.opLog.log(
            {
              userId: BigInt(operator.sub),
              username: operator.username,
              module: LOG_MODULES.PRODUCT,
              action: LOG_ACTIONS.BRAND_CREATE,
              targetId: row.id,
              targetDesc: `品牌 ${row.name}`,
              ip,
            },
            { tx },
          );
          const created = this.toDto(row);
          return created;
      },
    ).catch((e) => refineNameConflict(this.prisma, 'brand', '品牌', dto.name, e));
  }

  async update(dto: BrandUpdateDto, operator: JwtUserPayload, ip: string) {
    return withWriteTx(
      this.prisma,
      { unique: { code: ERR.PRODUCT.BRAND_EXISTS, message: '品牌名称已存在' }, context: 'brandUpdate' },
      async (tx) => {
          const before = await tx.brand.findUnique({
            where: { id: BigInt(dto.id) },
            select: {
              id: true,
              name: true,
              status: true,
              remark: true,
              version: true,
              createdAt: true,
            },
          });
          if (!before) {
            throw new BizException(ERR.PRODUCT.BRAND_NOT_FOUND, '品牌不存在或已被删除');
          }
          assertCasVersion(before, BRAND_CAS, dto.version);

          const patch = {
            ...(dto.name !== undefined && dto.name !== before.name
              ? {
                  name: dto.name,
                  nameNorm: normalizeForDup(dto.name),
                  searchToken: buildBrandSearchText(dto.name),
                }
              : {}),
            ...(dto.status !== undefined && dto.status !== before.status
              ? { status: dto.status }
              : {}),
            ...(dto.remark !== undefined && dto.remark !== before.remark
              ? { remark: dto.remark }
              : {}),
          };
          const nameChanged = 'name' in patch;
          const statusChanged = 'status' in patch;
          const remarkChanged = 'remark' in patch;
          if (!nameChanged && !statusChanged && !remarkChanged) {
            return this.toDto(before);
          }

          const rows = await tx.brand.updateManyAndReturn({
            where: { id: BigInt(dto.id), version: dto.version },
            data: { ...patch, version: { increment: 1 } },
          });

          const row = await requireCasRow(
            rows[0] ?? null,
            () => tx.brand.findUnique({ where: { id: BigInt(dto.id) }, select: { version: true } }),
            BRAND_CAS,
            dto.version,
          );

          await this.opLog.log(
            {
              userId: BigInt(operator.sub),
              username: operator.username,
              module: LOG_MODULES.PRODUCT,
              action: LOG_ACTIONS.BRAND_UPDATE,
              targetId: row.id,
              targetDesc: `品牌 ${row.name}`,
              detail: {

                ...(nameChanged ? { before: before.name, after: row.name } : {}),
                ...(statusChanged
                  ? { statusBefore: before.status, statusAfter: row.status }
                  : {}),

                ...(remarkChanged
                  ? { remarkBefore: before.remark, remarkAfter: row.remark }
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
      return refineNameConflict(this.prisma, 'brand', '品牌', dto.name, e, BigInt(dto.id));
    });
  }

  async delete(dto: BrandIdDto, operator: JwtUserPayload, ip: string) {

    const result = await withWriteTx(
      this.prisma,
      {

        fk: {
          code: ERR.PRODUCT.IN_USE,
          message: '删除瞬间有商品挂上了该品牌，本次未删除，请刷新后重试',
        },
        context: 'brandDelete',
      },
      async (tx) => {
          const before = await tx.brand.findUnique({
            where: { id: BigInt(dto.id) },
            select: { name: true, status: true, version: true },
          });

          assertCasVersion(before, BRAND_CAS, dto.version);

          const referenced = await tx.product.findFirst({
            where: { brandId: BigInt(dto.id) },
            select: { id: true },
          });
          if (referenced) {
            throw new BizException(ERR.PRODUCT.IN_USE, '该品牌已被商品引用，无法删除');
          }

          const deleted = await tx.brand.deleteMany({
            where: { id: BigInt(dto.id), version: dto.version },
          });
          if (deleted.count === 0) return { count: 0 };
          await this.opLog.log(
            {
              userId: BigInt(operator.sub),
              username: operator.username,
              module: LOG_MODULES.PRODUCT,
              action: LOG_ACTIONS.BRAND_DELETE,
              targetId: BigInt(dto.id),
              targetDesc: `品牌 ${before.name}`,
              detail: { name: before.name, status: before.status },
              ip,
            },
            { tx },
          );

          return { count: deleted.count };
      },
    );
    if (result.count === 0) {
      const still = await this.prisma.brand.findUnique({
        where: { id: BigInt(dto.id) },
        select: { version: true },
      });
      if (!still) throw new BizException(ERR.PRODUCT.BRAND_NOT_FOUND, '品牌不存在或已被删除');
      if (still.version === dto.version) {
        throw new BizException(ERR.SYSTEM.DATA_CONFLICT, '删除未生效，请稍后重试');
      }
      throwVersionConflict({
        domain: BRAND_CAS.domain,
        code: BRAND_CAS.conflict.code,
        message: BRAND_CAS.conflict.message,
        currentVersion: still.version,
        expectedVersion: dto.version,
      });
    }
    return { success: true as const };
  }

  async batchStatus(
    dto: BrandBatchStatusDto,
    operator: JwtUserPayload,
    ip: string,
  ): Promise<BrandBatchStatusResult> {
    const ids = dto.ids.map((n) => BigInt(n));

    return withWriteTx(this.prisma, { context: 'brandBatchStatus' }, async (tx) => {

          const rows = await tx.brand.updateManyAndReturn({
            where: { id: { in: ids }, status: { not: dto.status } },
            data: { status: dto.status, version: { increment: 1 } },
            select: { id: true },
          });
          const changedIds = rows.map((r) => toWireId(r.id));
          const changedSet = new Set(changedIds);

          const rest = dto.ids.filter((id) => !changedSet.has(id));
          const existing =
            rest.length > 0
              ? await tx.brand.findMany({
                  where: { id: { in: rest.map((n) => BigInt(n)) } },
                  select: { id: true },
                })
              : [];
          const existingSet = new Set(existing.map((r) => toWireId(r.id)));
          const skipped: BrandBatchStatusResult['skipped'] = rest.map((id) => ({
            id,
            reason: existingSet.has(id) ? 'already' : 'missing',
          }));
          await this.opLog.log(
            {
              userId: BigInt(operator.sub),
              username: operator.username,
              module: LOG_MODULES.PRODUCT,
              action: LOG_ACTIONS.BRAND_BATCH_STATUS,
              targetDesc: `品牌批量${BRAND_STATUS_NAMES[dto.status]}（${changedIds.length} 个）`,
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
          const result: BrandBatchStatusResult = { updated: changedIds.length, skipped };
          return result;
      },
    );
  }

  async batchDelete(
    dto: BrandBatchIdsDto,
    operator: JwtUserPayload,
    ip: string,
  ): Promise<BrandBatchDeleteResult> {
    const ids = dto.ids.map((id) => BigInt(id));
    const brands = await this.prisma.brand.findMany({
      where: { id: { in: ids } },
      select: { id: true, name: true },
    });
    const nameOf = new Map(brands.map((b) => [String(b.id), b.name]));

    const referenced = await this.prisma.product.groupBy({
      by: ['brandId'],
      where: { brandId: { in: ids } },
      _count: { _all: true },
    });
    const referencedIds = new Set(referenced.map((r) => String(r.brandId)));

    const skipped: BrandBatchDeleteResult['skipped'] = [];
    const deletable: bigint[] = [];
    for (const id of dto.ids) {
      const name = nameOf.get(String(id));
      if (!name) {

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
            message: '删除瞬间有商品挂上了引用，本次未删除任何品牌，请刷新后重试',
          },
          context: 'brandBatchDelete',
        },
        async (tx) => {
            const idList = Prisma.join(deletable.map((id) => Prisma.sql`${id}::bigint`));
            const locked = await tx.$queryRaw<Array<{ id: bigint; name: string }>>`
              SELECT id, name FROM brands WHERE id IN (${idList}) ORDER BY id FOR UPDATE
            `;
            const alive = new Set(locked.map((r) => String(r.id)));
            const vanished = deletable.filter((id) => !alive.has(String(id)));
            const lockedIds = locked.map((r) => r.id);
            const refRows = lockedIds.length
              ? await tx.product.groupBy({
                  by: ['brandId'],
                  where: { brandId: { in: lockedIds } },
                  _count: { _all: true },
                })
              : [];
            const refSet = new Set(refRows.map((r) => String(r.brandId)));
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
              const result = await tx.brand.deleteMany({ where: { id: { in: removable.map((r) => r.id) } } });
              count = result.count;
            }

            await this.opLog.log(
              {
                userId: BigInt(operator.sub),
                username: operator.username,
                module: LOG_MODULES.PRODUCT,
                action: LOG_ACTIONS.BRAND_BATCH_DELETE,
                targetDesc: `品牌批量删除（${count} 个，跳过 ${allSkipped.length} 个）`,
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

            return { count, skipped: allSkipped };
        },
      );
      deleted = outcome.count;
      finalSkipped = outcome.skipped;
    } else {

      await withWriteTx(this.prisma, { context: 'brandBatchDeleteEmpty' }, async (tx) => {
        await this.opLog.log(
          {
            userId: BigInt(operator.sub),
            username: operator.username,
            module: LOG_MODULES.PRODUCT,
            action: LOG_ACTIONS.BRAND_BATCH_DELETE,
            targetDesc: `品牌批量删除（0 个，跳过 ${skipped.length} 个）`,
            detail: { attempted, deleted: 0, candidates: [], skipped },
            ip,
          },
          { tx },
        );
      });
    }

    return { deleted, skipped: finalSkipped };
  }

  async options(query: BrandOptionsQuery) {
    const and: Prisma.BrandWhereInput[] = [];
    const keywordWhere = brandKeywordWhere(query.keyword);
    if (Object.keys(keywordWhere).length > 0) and.push(keywordWhere as Prisma.BrandWhereInput);
    if (!query.includeDisabled) {
      const statusOr: Prisma.BrandWhereInput[] = [{ status: BRAND_STATUS.ENABLED }];
      if (query.selectedIds?.length) {
        statusOr.push({ id: { in: query.selectedIds.map((v) => BigInt(v)) } });
      }
      and.push({ OR: statusOr });
    }
    const rows = await this.prisma.brand.findMany({
      where: and.length > 0 ? { AND: and } : {},
      orderBy: { id: 'asc' },
      select: { id: true, name: true, status: true, searchToken: true },
    });

    return {
      list: rows.map((r) => ({
        id: toWireId(r.id),
        name: r.name,
        status: r.status as BrandDto['status'],
        searchToken: r.searchToken,
      })),
    };
  }

  async ensure(dto: BrandEnsureDto, operator: JwtUserPayload, ip: string): Promise<BrandEnsureResult> {
    const existing = await findMasterDataByName(this.prisma, 'brand', dto.name);
    if (existing) {
      this.assertEnabled(existing);
      return { id: toWireId(existing.id), name: existing.name, created: false };
    }
    try {

      const row = await withWriteTx(this.prisma, { context: 'brandEnsure' }, async (tx) => {
            const created = await tx.brand.create({
              data: {
                name: dto.name,
                nameNorm: normalizeForDup(dto.name),
                searchToken: buildBrandSearchText(dto.name),
                creatorId: BigInt(operator.sub),
              },
              select: { id: true, name: true },
            });
            await this.opLog.log(
              {
                userId: BigInt(operator.sub),
                username: operator.username,
                module: LOG_MODULES.PRODUCT,
                action: LOG_ACTIONS.BRAND_ENSURE,
                targetId: created.id,
                targetDesc: `品牌 ${created.name}（随手建）`,
                ip,
              },
              { tx },
            );
            return created;
      });
      return { id: toWireId(row.id), name: row.name, created: true };
    } catch (e) {

      if (isPrismaKnownError(e, PRISMA_CODES.UNIQUE)) {
        const row = await findMasterDataByName(this.prisma, 'brand', dto.name);
        if (row) {
          this.assertEnabled(row);
          return { id: toWireId(row.id), name: row.name, created: false };
        }
      }
      throw e;
    }
  }

  private assertEnabled(row: { id: bigint; name: string; status: string }) {
    if (row.status === BRAND_STATUS.DISABLED) {
      const details: ArchiveNameConflictDetails = {
        reason: 'archive_disabled_conflict',
        existing: { id: toWireId(row.id), name: row.name, status: row.status },
      };
      throw new BizException(ERR.PRODUCT.BRAND_DISABLED, disabledMessage('品牌', row.name), details);
    }
  }

  private toDto(r: {
    id: bigint;
    name: string;
    status: string;
    remark: string | null;
    createdAt: Date;
    version: number;
  }): BrandDto {
    return {
      id: toWireId(r.id),
      name: r.name,
      status: r.status as BrandDto['status'],
      remark: r.remark,
      createdAt: formatDateTime(r.createdAt),
      version: r.version,
    };
  }
}
