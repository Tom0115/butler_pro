import { Injectable } from '@nestjs/common';
import { normalizeForDup } from '../../../common/utils/name-dup.js';
import { toWireId, toDbId } from '../../../common/utils/wire-id.js';
import { BRAND_STATUS, BRAND_STATUS_NAMES, BRAND_UPDATE_FIELDS, ERR, LOG_ACTIONS, LOG_MODULES } from '@butler/api-contracts';
import type {
  BrandBatchDeleteResult,
  BrandBatchIdsDto,
  BrandBatchStatusDto,
  BrandBatchStatusResult,
  BrandDeleteDto,
  BrandDto,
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
import { brandAuditSnapshot, type BrandDeleteBeforeRow } from './audit.js';
import { type CasDomain, type CasPatch, casAuditDetail, changedKeys, updateWithCas } from '../../../common/crud/cas.js';
import { formatDateTime } from '../../../common/utils/date.js';
import { containsPattern, prefixPattern } from '../../../common/utils/like-escape.js';
import { type KeywordPhrase, buildBrandSearchText, parseKeywordQuery } from '../../../common/utils/search-text.js';
import { OperationLogService } from '../../system/operation-log.service.js';
import type { AuthUser } from '../../auth/auth.decorators.js';
import { runRowDelete } from '../../../common/crud/row-delete.js';
import { runBatchStatus } from '../../../common/crud/batch-status.js';
import { runBatchDelete } from '../../../common/crud/batch-delete.js';

const BRAND_CAS: CasDomain = {
  domain: 'brand',
  notFound: { code: ERR.PRODUCT.BRAND_NOT_FOUND, message: '品牌不存在或已被删除' },
  conflict: { code: ERR.PRODUCT.BRAND_VERSION_CONFLICT, message: '该品牌已被他人修改，请刷新后重试' },
};

type BrandCasPatch = CasPatch<Prisma.BrandUpdateManyMutationInput>;

const BRAND_DUP_CREATE_MESSAGE =
  '品牌名称已存在；若属已停用的品牌，请在品牌管理中取消「隐藏停用品牌」后启用';
const BRAND_DUP_UPDATE_MESSAGE =
  '品牌名称已存在（停用档同样占用名称）；请换一个名称，或到品牌管理核对同名档案';

type BrandPageRow = {
  id: bigint | null;
  name: string;
  status: string;
  remark: string | null;
  createdAt: Date;
  version: number;
  total_count: bigint | number;
};

@Injectable()
export class BrandService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly opLog: OperationLogService,
  ) {}

  async list(query: BrandListQuery) {
    const keyword = query.keyword ?? '';
    const conds: Prisma.Sql[] = [];
    if (query.status) conds.push(Prisma.sql`status = ${query.status}::"BrandStatus"`);
    conds.push(...this.keywordTokenConds(parseKeywordQuery(keyword)));
    const whereSql =
      conds.length > 0 ? Prisma.sql`WHERE ${Prisma.join(conds, ' AND ')}` : Prisma.empty;
    const rank = this.nameRankSql(keyword);
    const orderSql = rank
      ? Prisma.sql`ORDER BY ${rank}, id DESC`
      : Prisma.sql`ORDER BY id DESC`;
    const skip = (query.page - 1) * query.pageSize;
    const rows = await this.prisma.$queryRaw<BrandPageRow[]>(Prisma.sql`
      SELECT p.*, c.total_count
      FROM (SELECT count(*) AS total_count FROM brands ${whereSql}) c
      LEFT JOIN (
        SELECT id, name, status::text AS status, remark, created_at AS "createdAt", version
        FROM brands
        ${whereSql}
        ${orderSql}
        LIMIT ${query.pageSize} OFFSET ${skip}
      ) p ON true
    `);
    const total = Number(rows[0]?.total_count ?? 0);
    return {
      list: rows
        .filter((r): r is BrandPageRow & { id: bigint } => r.id != null)
        .map((r) => this.toDto(r)),
      total,
    };
  }

  async detail(query: BrandIdDto): Promise<BrandDto> {
    const row = await this.prisma.brand.findUnique({
      where: { id: toDbId(query.id) },
      select: { id: true, name: true, status: true, remark: true, createdAt: true, version: true },
    });
    if (!row) throw new BizException(ERR.PRODUCT.BRAND_NOT_FOUND, '品牌不存在或已被删除');
    return this.toDto(row);
  }

  async create(dto: BrandSaveDto, operator: AuthUser) {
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
              creatorId: operator.id,
            },
          });
          await this.opLog.log(
            {
              userId: operator.id,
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

  async update(dto: BrandUpdateDto, operator: AuthUser) {
    return withWriteTx(
      this.prisma,
      { unique: { code: ERR.PRODUCT.BRAND_EXISTS, message: BRAND_DUP_UPDATE_MESSAGE }, context: 'brandUpdate' },
      async (tx) => {
        const outcome = await updateWithCas({
          domain: BRAND_CAS,
          id: toDbId(dto.id),
          expectedVersion: dto.version,
          loadBefore: () =>
            tx.brand.findUnique({
              where: { id: toDbId(dto.id) },
              select: {
                id: true,
                name: true,
                status: true,
                remark: true,
                version: true,
                createdAt: true,
              },
            }),
          buildPatch: (b): BrandCasPatch => {
            const changedFields = changedKeys(BRAND_UPDATE_FIELDS, dto, b);
            const next: BrandCasPatch = {};
            const name = dto.name;
            if (name !== undefined && changedFields.has('name')) {
              next.name = name;
              next.nameNorm = normalizeForDup(name);
              next.searchToken = buildBrandSearchText(name);
            }
            if (changedFields.has('status')) next.status = dto.status;
            if (changedFields.has('remark')) next.remark = dto.remark;
            return next;
          },
          update: (where, data) => tx.brand.updateManyAndReturn({ where, data }),
          reload: () =>
            tx.brand.findUnique({ where: { id: toDbId(dto.id) }, select: { version: true } }),
        });
        if (!outcome.changed) return this.toDto(outcome.before);
        const { before, row, patch } = outcome;
        const changedFields = BRAND_UPDATE_FIELDS.filter((k) => k in patch);
        await this.opLog.log(
          {
            userId: operator.id,
            username: operator.username,
            module: LOG_MODULES.PRODUCT,
            action: LOG_ACTIONS.BRAND_UPDATE,
            targetId: row.id,
            targetDesc: `品牌 ${row.name}`,
            detail: casAuditDetail(before, row, changedFields),
          },
          { tx },
        );
        return this.toDto(row);
      },
    );
  }
  async delete(dto: BrandDeleteDto, operator: AuthUser) {
    return runRowDelete<BrandDeleteBeforeRow>({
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
          where: { id: toDbId(dto.id) },
          select: { name: true, status: true, remark: true, version: true },
        }),
      snapshot: brandAuditSnapshot,
      inUseReason: async (tx, id) =>
        (await tx.product.findFirst({ where: { brandId: id }, select: { id: true } })) !== null
          ? '已被商品引用'
          : null,
      deleteRow: async (tx, id, version) =>
        (await tx.brand.deleteMany({ where: { id, version } })).count,
      reloadVersion: () =>
        this.prisma.brand.findUnique({ where: { id: toDbId(dto.id) }, select: { version: true } }),
    });
  }
  async batchStatus(
    dto: BrandBatchStatusDto,
    operator: AuthUser,
  ): Promise<BrandBatchStatusResult> {
    return runBatchStatus({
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
      markChanged: (tx, ids, status) =>
        tx.brand.updateManyAndReturn({
          where: { id: { in: ids }, status: { not: status } },
          data: { status, version: { increment: 1 } },
          select: { id: true },
        }),
      findExisting: (tx, rest) =>
        tx.brand.findMany({ where: { id: { in: rest } }, select: { id: true } }),
    });
  }
  async batchDelete(
    dto: BrandBatchIdsDto,
    operator: AuthUser,
  ): Promise<BrandBatchDeleteResult> {
    return runBatchDelete({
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
      inUseReasons: (ids, tx) => this.findInUseReasons(ids, tx),
      deleteRows: async (tx, ids) =>
        (await tx.brand.deleteMany({ where: { id: { in: ids } } })).count,
    });
  }

  private async findInUseReasons(
    ids: bigint[],
    db: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<Map<string, string>> {
    if (ids.length === 0) return new Map();
    const rows = await db.product.groupBy({
      by: ['brandId'],
      where: { brandId: { in: ids } },
      _count: { _all: true },
    });
    return new Map(
      rows
        .filter((r): r is typeof r & { brandId: bigint } => r.brandId !== null)
        .map((r) => [toWireId(r.brandId), '已被商品引用']),
    );
  }
  async options(query: BrandOptionsQuery) {
    const selectedIds = (query.selectedIds ?? []).map((v) => toDbId(v));
    const browse: Prisma.Sql[] = [];
    if (!query.includeDisabled) {
      browse.push(Prisma.sql`status = ${BRAND_STATUS.ENABLED}::"BrandStatus"`);
    }
    browse.push(...this.keywordTokenConds(parseKeywordQuery(query.keyword ?? '')));
    const browseSql = browse.length > 0 ? Prisma.join(browse, ' AND ') : Prisma.sql`TRUE`;
    const whereSql =
      selectedIds.length > 0
        ? Prisma.sql`WHERE ((${browseSql}) OR id IN (${Prisma.join(selectedIds)}))`
        : Prisma.sql`WHERE ${browseSql}`;
    const orderParts: Prisma.Sql[] = [];
    if (selectedIds.length > 0) {
      orderParts.push(Prisma.sql`(id IN (${Prisma.join(selectedIds)})) DESC`);
    }
    const rank = this.nameRankSql(query.keyword ?? '');
    if (rank) orderParts.push(rank);
    orderParts.push(Prisma.sql`id DESC`);
    const orderSql = Prisma.sql`ORDER BY ${Prisma.join(orderParts, ', ')}`;
    const rows = await this.prisma.$queryRaw<
      Array<{ id: bigint; name: string; status: string; searchToken: string }>
    >(
      Prisma.sql`SELECT id, name, status::text AS status, search_token AS "searchToken" FROM brands ${whereSql} ${orderSql}`,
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

  private keywordTokenConds(units: KeywordPhrase[]): Prisma.Sql[] {
    return units.map(
      (unit) => Prisma.sql`search_token LIKE ${containsPattern(unit.compact || unit.raw)}`,
    );
  }

  private nameRankSql(keyword: string): Prisma.Sql | null {
    if (!keyword) return null;
    const exact = normalizeForDup(keyword);
    return Prisma.sql`(CASE WHEN name_norm = ${exact} THEN 0 WHEN name_norm LIKE ${prefixPattern(exact)} THEN 1 ELSE 2 END)`;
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
