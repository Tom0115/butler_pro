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
import { type CasDomain } from '../../../common/crud/cas.js';
import { updateWithCas } from '../../../common/crud/update-with-cas.js';
import { isPrismaKnownError, PRISMA_CODES } from '../../../common/prisma/prisma-codes.js';
import { formatDateTime } from '../../../common/utils/date.js';
import { escapeLikePattern } from '../../../common/utils/like-escape.js';
import { buildBrandSearchText } from '../../../common/utils/search-text.js';
import { OperationLogService } from '../../system/operation-log.service.js';
import type { JwtUserPayload } from '../../auth/auth.decorators.js';
import { findMasterDataByName } from './master-data-shared.js';
import { assertArchiveEnabled } from '../../../common/crud/archive-name.js';
import { runArchiveDelete, runArchiveBatchStatus, runArchiveBatchDelete } from '../../../common/crud/archive-write.js';

function brandKeywordSql(keyword?: string): Prisma.Sql | null {
  const term = keyword?.trim().toLowerCase();
  if (!term) return null;
  const pattern = `%${escapeLikePattern(term)}%`;
  return Prisma.sql`(search_token LIKE ${pattern} OR name ILIKE ${pattern})`;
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
    const keywordSql = brandKeywordSql(query.keyword);
    if (keywordSql) conds.push(keywordSql);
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

  async create(dto: BrandSaveDto, operator: JwtUserPayload) {
    return withWriteTx(
      this.prisma,
      { unique: { code: ERR.PRODUCT.BRAND_EXISTS, message: '品牌名称已存在；若属已停用的品牌，请在品牌管理中取消「隐藏停用品牌」后启用' }, context: 'brandCreate' },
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
            },
            { tx },
          );
          const created = this.toDto(row);
          return created;
      },
    );
  }

  async update(dto: BrandUpdateDto, operator: JwtUserPayload) {
    return withWriteTx(
      this.prisma,
      { unique: { code: ERR.PRODUCT.BRAND_EXISTS, message: '品牌名称已存在；若属已停用的品牌，请在品牌管理中取消「隐藏停用品牌」后启用' }, context: 'brandUpdate' },
      async (tx) => {
        const { before, row, patch, changed } = await updateWithCas({
          domain: BRAND_CAS,
          id: BigInt(dto.id),
          expectedVersion: dto.version,
          loadBefore: () =>
            tx.brand.findUnique({
              where: { id: BigInt(dto.id) },
              select: {
                id: true,
                name: true,
                status: true,
                remark: true,
                version: true,
                createdAt: true,
              },
            }),
          buildPatch: (b) => ({
            ...(dto.name !== undefined && dto.name !== b.name
              ? {
                  name: dto.name,
                  nameNorm: normalizeForDup(dto.name),
                  searchToken: buildBrandSearchText(dto.name),
                }
              : {}),
            ...(dto.status !== undefined && dto.status !== b.status ? { status: dto.status } : {}),
            ...(dto.remark !== undefined && dto.remark !== b.remark ? { remark: dto.remark } : {}),
          }),
          update: (where, data) =>
            tx.brand.updateManyAndReturn({
              where,
              data: data as Prisma.BrandUpdateManyMutationInput,
            }),
          reload: () =>
            tx.brand.findUnique({ where: { id: BigInt(dto.id) }, select: { version: true } }),
        });
        if (!changed) return this.toDto(row);
        await this.opLog.log(
          {
            userId: BigInt(operator.sub),
            username: operator.username,
            module: LOG_MODULES.PRODUCT,
            action: LOG_ACTIONS.BRAND_UPDATE,
            targetId: row.id,
            targetDesc: `品牌 ${row.name}`,
            detail: {
              ...('name' in patch ? { before: before.name, after: row.name } : {}),
              ...('status' in patch ? { statusBefore: before.status, statusAfter: row.status } : {}),
              ...('remark' in patch ? { remarkBefore: before.remark, remarkAfter: row.remark } : {}),
            },
          },
          { tx },
        );
        return this.toDto(row);
      },
    );
  }
  async delete(dto: BrandIdDto, operator: JwtUserPayload) {
    return runArchiveDelete({
      prisma: this.prisma,
      opLog: this.opLog,
      operator,
      cas: BRAND_CAS,
      id: dto.id,
      version: dto.version,
      context: 'brandDelete',
      label: '品牌',
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.BRAND_DELETE,
      inUseCode: ERR.PRODUCT.IN_USE,
      inUseRaceMessage: '删除瞬间有商品挂上了该品牌，本次未删除，请刷新后重试',
      inUseMessage: () => '该品牌已被商品引用，无法删除',
      loadBefore: (tx) =>
        tx.brand.findUnique({
          where: { id: BigInt(dto.id) },
          select: { name: true, status: true, version: true },
        }),
      referenceReason: async (tx, id) =>
        (await tx.product.findFirst({ where: { brandId: id }, select: { id: true } })) !== null
          ? '已被商品引用'
          : null,
      deleteRow: async (tx, id, version) =>
        (await tx.brand.deleteMany({ where: { id, version } })).count,
      reloadVersion: () =>
        this.prisma.brand.findUnique({ where: { id: BigInt(dto.id) }, select: { version: true } }),
    });
  }
  async batchStatus(
    dto: BrandBatchStatusDto,
    operator: JwtUserPayload,
  ): Promise<BrandBatchStatusResult> {
    return runArchiveBatchStatus({
      prisma: this.prisma,
      opLog: this.opLog,
      operator,
      ids: dto.ids,
      status: dto.status,
      statusLabel: BRAND_STATUS_NAMES[dto.status],
      context: 'brandBatchStatus',
      label: '品牌',
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.BRAND_BATCH_STATUS,
      markChanged: (tx, ids) =>
        tx.brand.updateManyAndReturn({
          where: { id: { in: ids }, status: { not: dto.status } },
          data: { status: dto.status, version: { increment: 1 } },
          select: { id: true },
        }),
      findExisting: (tx, rest) =>
        tx.brand.findMany({ where: { id: { in: rest } }, select: { id: true } }),
    });
  }
  async batchDelete(
    dto: BrandBatchIdsDto,
    operator: JwtUserPayload,
  ): Promise<BrandBatchDeleteResult> {
    return runArchiveBatchDelete({
      prisma: this.prisma,
      opLog: this.opLog,
      operator,
      ids: dto.ids,
      context: 'brandBatchDelete',
      label: '品牌',
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.BRAND_BATCH_DELETE,
      table: 'brands',
      inUseCode: ERR.PRODUCT.IN_USE,
      inUseRaceMessage: '删除瞬间有商品挂上了引用，本次未删除任何品牌，请刷新后重试',
      listNames: (ids) =>
        this.prisma.brand.findMany({
          where: { id: { in: ids } },
          select: { id: true, name: true },
        }),
      referenceReasons: async (ids) => {
        const rows = await this.prisma.product.groupBy({
          by: ['brandId'],
          where: { brandId: { in: ids } },
          _count: { _all: true },
        });
        return new Map(rows.map((r) => [String(r.brandId), '已被商品引用']));
      },
      refCheck: async (tx, aliveIds) => {
        const rows = await tx.product.groupBy({
          by: ['brandId'],
          where: { brandId: { in: aliveIds } },
          _count: { _all: true },
        });
        return new Map(rows.map((r) => [String(r.brandId), '已被商品引用']));
      },
      deleteRows: async (tx, ids) =>
        (await tx.brand.deleteMany({ where: { id: { in: ids } } })).count,
    });
  }
  async options(query: BrandOptionsQuery) {
    const conds: Prisma.Sql[] = [];
    const keywordSql = brandKeywordSql(query.keyword);
    if (keywordSql) conds.push(keywordSql);
    if (!query.includeDisabled) {
      if (query.selectedIds?.length) {
        conds.push(
          Prisma.sql`(status::text = ${BRAND_STATUS.ENABLED} OR id IN (${Prisma.join(query.selectedIds.map((v) => BigInt(v)))}))`,
        );
      } else {
        conds.push(Prisma.sql`status::text = ${BRAND_STATUS.ENABLED}`);
      }
    }
    const whereSql =
      conds.length > 0 ? Prisma.sql`WHERE ${Prisma.join(conds, ' AND ')}` : Prisma.empty;
    const rows = await this.prisma.$queryRaw<
      Array<{ id: bigint; name: string; status: string; searchToken: string }>
    >(
      Prisma.sql`SELECT id, name, status::text AS status, search_token AS "searchToken" FROM brands ${whereSql} ORDER BY id ASC`,
    );
    return {
      list: rows.map((r) => ({
        id: toWireId(r.id),
        name: r.name,
        status: r.status as BrandDto['status'],
        searchToken: r.searchToken,
      })),
    };
  }

  async ensure(dto: BrandEnsureDto, operator: JwtUserPayload): Promise<BrandEnsureResult> {
    const existing = await findMasterDataByName(this.prisma, dto.name);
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
              },
              { tx },
            );
            return created;
      });
      return { id: toWireId(row.id), name: row.name, created: true };
    } catch (e) {

      if (isPrismaKnownError(e, PRISMA_CODES.UNIQUE)) {
        const row = await findMasterDataByName(this.prisma, dto.name);
        if (row) {
          this.assertEnabled(row);
          return { id: toWireId(row.id), name: row.name, created: false };
        }
      }
      throw e;
    }
  }

  private assertEnabled(row: { id: bigint; name: string; status: string }) {
    assertArchiveEnabled(row, {
      disabledStatus: BRAND_STATUS.DISABLED,
      code: ERR.PRODUCT.BRAND_DISABLED,
      label: '品牌',
    });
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
