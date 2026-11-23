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
  BrandDetailQuery,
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
import { brandAuditSnapshot, type BrandDeleteBeforeRow } from './master-data-audit.js';
import { type CasDomain, updateWithCas } from '../../../common/crud/cas.js';
import { formatDateTime } from '../../../common/utils/date.js';
import { containsPattern } from '../../../common/utils/like-escape.js';
import { buildBrandSearchText } from '../../../common/utils/search-text.js';
import { OperationLogService } from '../../system/operation-log.service.js';
import type { JwtUserPayload } from '../../auth/auth.decorators.js';
import { runArchiveDelete, runArchiveBatchStatus, runArchiveBatchDelete } from './archive-write.js';
import { listArchivePage } from './archive-list-page.js';

function brandKeywordSql(keyword?: string): Prisma.Sql | null {
  const term = keyword?.trim().toLowerCase();
  if (!term) return null;
  const pattern = containsPattern(term);
  return Prisma.sql`(search_token LIKE ${pattern} OR name ILIKE ${pattern})`;
}

const BRAND_CAS: CasDomain = {
  domain: 'brand',
  notFound: { code: ERR.PRODUCT.BRAND_NOT_FOUND, message: '品牌不存在或已被删除' },
  conflict: { code: ERR.PRODUCT.BRAND_VERSION_CONFLICT, message: '该品牌已被他人修改，请刷新后重试' },
};

const BRAND_UPDATE_FIELDS = ['name', 'status', 'remark'] as const;

const BRAND_DUP_CREATE_MESSAGE =
  '品牌名称已存在；若属已停用的品牌，请在品牌管理中取消「隐藏停用品牌」后启用';
const BRAND_DUP_UPDATE_MESSAGE =
  '品牌名称已存在（停用档同样占用名称）；请换一个名称，或到品牌管理核对同名档案';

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
    if (query.status) conds.push(Prisma.sql`status = ${query.status}::"BrandStatus"`);
    const keywordSql = brandKeywordSql(query.keyword);
    if (keywordSql) conds.push(keywordSql);
    const whereSql =
      conds.length > 0 ? Prisma.sql`WHERE ${Prisma.join(conds, ' AND ')}` : Prisma.empty;
    const { rows, total } = await listArchivePage<BrandPageRow>({
      db: this.prisma,
      table: 'brands',
      selectSql: Prisma.sql`id, name, status::text AS status, remark, created_at AS "createdAt", version`,
      whereSql,
      page: query.page,
      pageSize: query.pageSize,
    });
    return { list: rows.map((r) => this.toDto(r)), total };
  }

  async detail(query: BrandDetailQuery): Promise<BrandDto> {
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
      { unique: { code: ERR.PRODUCT.BRAND_EXISTS, message: BRAND_DUP_CREATE_MESSAGE }, context: 'brandCreate' },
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
              detail: { snapshot: brandAuditSnapshot(row) },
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
      { unique: { code: ERR.PRODUCT.BRAND_EXISTS, message: BRAND_DUP_UPDATE_MESSAGE }, context: 'brandUpdate' },
      async (tx) => {
        const outcome = await updateWithCas({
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
        if (!outcome.changed) return this.toDto(outcome.before);
        const { before, row, patch } = outcome;
        const changedFields = BRAND_UPDATE_FIELDS.filter((k) => k in patch);
        const beforeSnap: Record<string, unknown> = {};
        const afterSnap: Record<string, unknown> = {};
        for (const key of changedFields) {
          beforeSnap[key] = (before as unknown as Record<string, unknown>)[key];
          afterSnap[key] = (row as unknown as Record<string, unknown>)[key];
        }
        await this.opLog.log(
          {
            userId: BigInt(operator.sub),
            username: operator.username,
            module: LOG_MODULES.PRODUCT,
            action: LOG_ACTIONS.BRAND_UPDATE,
            targetId: row.id,
            targetDesc: `品牌 ${row.name}`,
            detail: { changed: changedFields, before: beforeSnap, after: afterSnap },
          },
          { tx },
        );
        return this.toDto(row);
      },
    );
  }
  async delete(dto: BrandIdDto, operator: JwtUserPayload) {
    return runArchiveDelete<BrandDeleteBeforeRow>({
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
      loadBefore: (tx): Promise<BrandDeleteBeforeRow | null> =>
        tx.brand.findUnique({
          where: { id: BigInt(dto.id) },
          select: { name: true, status: true, remark: true, version: true },
        }),
      snapshot: brandAuditSnapshot,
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
          Prisma.sql`(status = ${BRAND_STATUS.ENABLED}::"BrandStatus" OR id IN (${Prisma.join(query.selectedIds.map((v) => BigInt(v)))}))`,
        );
      } else {
        conds.push(Prisma.sql`status = ${BRAND_STATUS.ENABLED}::"BrandStatus"`);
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
