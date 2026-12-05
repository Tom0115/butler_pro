import { Injectable } from '@nestjs/common';
import { normalizeForDup } from '@butler/api-contracts';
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
  BrandSaveDto,
  BrandUpdateDto,
} from '@butler/api-contracts';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { withWriteTx } from '../../../common/crud/write-tx.js';
import { type CasDomain, type CasPatch, casAuditDetail, updateWithCas } from '../../../common/crud/cas.js';
import { changedFields } from '../../../common/crud/changed-fields.js';
import { formatDateTime } from '../../../common/utils/date.js';
import { buildBrandSearchText } from './brand-search-text.js';
import {
  buildProductSearchPlan,
  buildProductSearchWhere,
  relevanceOrderSql,
  type ProductSearchPhase,
  type ProductSearchPlan,
} from '../item/product-search.js';
import { OperationLogService } from '../../system/operation-log.service.js';
import type { AuthUser } from '../../auth/auth.decorators.js';
import { runRowDelete } from '../../../common/crud/row-delete.js';
import { runBatchStatus } from '../../../common/crud/batch-status.js';
import { runBatchDelete } from '../../../common/crud/batch-delete.js';

const BRAND_CAS: CasDomain = {
  domain: 'brand',
  notFound: { code: ERR.DICTIONARY.BRAND_NOT_FOUND, message: '品牌不存在或已被删除' },
  conflict: { code: ERR.DICTIONARY.BRAND_VERSION_CONFLICT, message: '该品牌已被他人修改，请刷新后重试' },
};

type BrandCasPatch = CasPatch<Prisma.BrandUpdateManyMutationInput>;

const BRAND_DUP_CREATE_MESSAGE =
  '品牌名称已存在；若属已停用的品牌，请在品牌管理中取消「隐藏停用品牌」后启用';
const BRAND_DUP_UPDATE_MESSAGE =
  '品牌名称已存在（停用档同样占用名称）；请换一个名称，或到品牌管理核对同名档案';

const BRAND_SELECT = {
  id: true,
  name: true,
  status: true,
  remark: true,
  createdAt: true,
  version: true,
} satisfies Prisma.BrandSelect;

type BrandSelectedRow = Prisma.BrandGetPayload<{ select: typeof BRAND_SELECT }>;

type BrandAuditRow = { name: string; status: string; remark: string | null };

function brandAuditSnapshot(row: BrandAuditRow): Record<string, unknown> {
  return { name: row.name, status: row.status, remark: row.remark };
}

function brandDerivedColumns(name: string): { nameNorm: string; searchText: string } {
  return {
    nameNorm: normalizeForDup(name),
    searchText: buildBrandSearchText(name),
  };
}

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
    const base: Prisma.Sql[] = [];
    if (query.status) base.push(Prisma.sql`status = ${query.status}::"BrandStatus"`);
    const keyword = query.keyword ?? '';
    if (!keyword.trim()) return this.fetchPage(query, base, null);

    const plan = buildProductSearchPlan(keyword);
    if (plan.phrases.length > 0) {
      const precise = await this.fetchPage(query, base, { plan, phase: 'precise' });
      if (precise.total > 0) return precise;
      if (plan.words.length === 0) return precise;
    }
    const fallback = await this.fetchPage(query, base, { plan, phase: 'fallback' });
    if (fallback.total > 0 || plan.looseWords == null) return fallback;
    return this.fetchPage(query, base, { plan, phase: 'fallback-split' });
  }

  private async fetchPage(
    query: BrandListQuery,
    base: Prisma.Sql[],
    search: { plan: ProductSearchPlan; phase: ProductSearchPhase } | null,
  ) {
    const kw = search
      ? await buildProductSearchWhere(this.prisma, search.plan, search.phase, base, 'brands', {
          brandSurface: false,
        })
      : null;
    const whereSql = kw
      ? Prisma.sql`WHERE ${kw}`
      : base.length > 0
        ? Prisma.sql`WHERE ${Prisma.join(base, ' AND ')}`
        : Prisma.empty;
    const orderSql = search
      ? Prisma.sql`ORDER BY ${relevanceOrderSql(
          search.plan.q,
          search.phase === 'fallback-split' ? (search.plan.looseWords ?? search.plan.words) : search.plan.words,
          undefined,
          { specSurface: false },
        )}`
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
      select: BRAND_SELECT,
    });
    if (!row) throw new BizException(ERR.DICTIONARY.BRAND_NOT_FOUND, '品牌不存在或已被删除');
    return this.toDto(row);
  }

  async create(dto: BrandSaveDto, operator: AuthUser) {
    return withWriteTx(
      this.prisma,
      { unique: { code: ERR.DICTIONARY.BRAND_EXISTS, message: BRAND_DUP_CREATE_MESSAGE }, context: 'brandCreate' },
      async (tx) => {
          const row = await tx.brand.create({
            data: { ...this.toData(dto), creatorId: operator.id },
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

  private toData(dto: BrandSaveDto) {
    return {
      name: dto.name,
      ...brandDerivedColumns(dto.name),
      status: BRAND_STATUS.ENABLED,
      remark: dto.remark ?? null,
    };
  }

  async update(dto: BrandUpdateDto, operator: AuthUser) {
    const id = toDbId(dto.id);
    return withWriteTx(
      this.prisma,
      { unique: { code: ERR.DICTIONARY.BRAND_EXISTS, message: BRAND_DUP_UPDATE_MESSAGE }, context: 'brandUpdate' },
      async (tx) => {
        const outcome = await updateWithCas({
          domain: BRAND_CAS,
          id,
          expectedVersion: dto.version,
          loadBefore: () => tx.brand.findUnique({ where: { id }, select: BRAND_SELECT }),
          buildPatch: (b): BrandCasPatch => {
            const changed = changedFields(BRAND_UPDATE_FIELDS, dto, b);
            const next: BrandCasPatch = {};
            const name = dto.name;
            if (name !== undefined && changed.has('name')) {
              next.name = name;
              const derived = brandDerivedColumns(name);
              next.nameNorm = derived.nameNorm;
              next.searchText = derived.searchText;
            }
            if (changed.has('status')) next.status = dto.status;
            if (changed.has('remark')) next.remark = dto.remark;
            return next;
          },
          update: (where, data) =>
            tx.brand.updateManyAndReturn({ where, data, select: BRAND_SELECT }),
          reload: () =>
            tx.brand.findUnique({ where: { id }, select: { version: true } }),
        });
        if (!outcome.changed) return this.toDto(outcome.before);
        const { before, row, patch } = outcome;
        const changed = BRAND_UPDATE_FIELDS.filter((k) => k in patch);
        await this.opLog.log(
          {
            userId: operator.id,
            username: operator.username,
            module: LOG_MODULES.PRODUCT,
            action: LOG_ACTIONS.BRAND_UPDATE,
            targetId: row.id,
            targetDesc: `品牌 ${row.name}`,
            detail: casAuditDetail(before, row, changed),
          },
          { tx },
        );
        return this.toDto(row);
      },
    );
  }
  async delete(dto: BrandDeleteDto, operator: AuthUser) {
    const id = toDbId(dto.id);
    return runRowDelete<BrandSelectedRow>({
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
      loadBefore: (tx) => tx.brand.findUnique({ where: { id }, select: BRAND_SELECT }),
      snapshot: brandAuditSnapshot,
      inUseReason: async (tx, id) =>
        (await this.findInUseReasons([id], tx)).get(toWireId(id)) ?? null,
      deleteRow: async (tx, id, version) =>
        (await tx.brand.deleteMany({ where: { id, version } })).count,
      reloadVersion: () =>
        this.prisma.brand.findUnique({ where: { id }, select: { version: true } }),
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
  async options() {
    const rows = await this.prisma.brand.findMany({
      orderBy: { id: 'desc' },
      select: { id: true, name: true, status: true, searchText: true },
    });
    return {
      list: rows.map((r) => ({
        id: toWireId(r.id),
        name: r.name,
        status: r.status as BrandDto['status'],
        searchText: r.searchText,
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
