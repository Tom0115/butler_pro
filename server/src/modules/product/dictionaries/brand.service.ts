import { Injectable } from '@nestjs/common';
import { toWireId, toDbId } from '../../../common/utils/wire-id.js';
import { BRAND_STATUS_NAMES, ERR, LOG_ACTIONS, LOG_MODULES } from '@butler/api-contracts';
import type {
  BatchDeleteResult,
  BatchStatusResult,
  BrandBatchIdsDto,
  BrandBatchStatusDto,
  BrandDeleteDto,
  BrandDto,
  BrandIdDto,
  BrandListQuery,
  BrandSaveDto,
  BrandUpdateDto,
} from '@butler/api-contracts';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { PrismaService } from '../../../common/prisma/prisma.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { withWriteTx } from '../../../common/db/write-tx.js';
import { casUpdate } from '../../../common/crud/cas.js';
import {
  buildProductSearchPlan,
  buildProductSearchWhere,
  relevanceOrderSql,
  type ProductSearchPhase,
  type ProductSearchPlan,
} from '../item/product-search.js';
import { OperationLogService } from '../../../common/logger/operation-log.service.js';
import type { AuthUser } from '../../../common/security/auth-context.js';
import { runRowDelete } from '../../../common/crud/row-delete.js';
import { runBatchStatus } from '../../../common/crud/batch-status.js';
import { runBatchDelete } from '../../../common/crud/batch-delete.js';
import {
  BRAND_BATCH_DELETE_RACE_MESSAGE,
  BRAND_CAS,
  BRAND_DELETE_RACE_MESSAGE,
  BRAND_DUP_CREATE,
  BRAND_DUP_UPDATE,
  BRAND_IN_USE_MESSAGE,
  BRAND_IN_USE_REASON,
  BRAND_NOT_FOUND,
  BRAND_ROW_SELECT,
  brandAuditSnapshot,
  brandCreateLogEntry,
  brandUpdateLogEntry,
  nextBrandSearchPhase,
  planBrandUpdate,
  toBrandCreateData,
  toBrandDto,
  type BrandRow,
  type BrandSearchPhaseOutcome,
} from './brand-plan.js';

type BrandPageRow = {
  id: bigint | null;
  name: string;
  status: string;
  remark: string | null;
  createdAt: Date;
  version: number;
  total_count: bigint | number;
};

type BrandListPage = { list: BrandDto[]; total: number };

@Injectable()
export class BrandService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly opLog: OperationLogService,
  ) {}

  async list(query: BrandListQuery): Promise<BrandListPage> {
    const base: Prisma.Sql[] = [];
    if (query.status) base.push(Prisma.sql`status = ${query.status}::"BrandStatus"`);
    const keyword = query.keyword ?? '';
    if (!keyword.trim()) return this.fetchPage(query, base, null);

    const plan = buildProductSearchPlan(keyword);
    const executed: BrandSearchPhaseOutcome[] = [];
    let page: BrandListPage | null = null;
    for (;;) {
      const phase = nextBrandSearchPhase(plan, executed);
      if (phase == null) return page!;
      const result = await this.fetchPage(query, base, { plan, phase });
      executed.push({ phase, total: result.total });
      page = result;
    }
  }

  private async fetchPage(
    query: BrandListQuery,
    base: Prisma.Sql[],
    search: { plan: ProductSearchPlan; phase: ProductSearchPhase } | null,
  ): Promise<BrandListPage> {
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
        .map((r) => toBrandDto(r)),
      total,
    };
  }

  async detail(query: BrandIdDto): Promise<BrandDto> {
    const row = await this.prisma.brand.findUnique({
      where: { id: toDbId(query.id) },
      select: BRAND_ROW_SELECT,
    });
    if (!row) throw new BizException(BRAND_NOT_FOUND.code, BRAND_NOT_FOUND.message);
    return toBrandDto(row);
  }

  async create(dto: BrandSaveDto, operator: AuthUser): Promise<BrandDto> {
    return withWriteTx(
      this.prisma,
      { unique: BRAND_DUP_CREATE, context: 'brandCreate' },
      async (tx) => {
        const row = await tx.brand.create({
          data: { ...toBrandCreateData(dto), creatorId: operator.id },
        });
        await this.opLog.log(brandCreateLogEntry(operator, row), { tx });
        return toBrandDto(row);
      },
    );
  }

  async update(dto: BrandUpdateDto, operator: AuthUser): Promise<BrandDto> {
    const id = toDbId(dto.id);
    return withWriteTx(
      this.prisma,
      { unique: BRAND_DUP_UPDATE, context: 'brandUpdate' },
      async (tx) => {
        const outcome = await casUpdate({
          domain: BRAND_CAS,
          id,
          expectedVersion: dto.version,
          load: () => tx.brand.findUnique({ where: { id }, select: BRAND_ROW_SELECT }),
          plan: (before) => planBrandUpdate(dto, before),
          write: (where, data) =>
            tx.brand.updateManyAndReturn({ where, data, select: BRAND_ROW_SELECT }),
        });
        if (!outcome.changed) return toBrandDto(outcome.before);
        const { before, row } = outcome;
        await this.opLog.log(brandUpdateLogEntry(operator, before, row, outcome.changedFields), { tx });
        return toBrandDto(row);
      },
    );
  }

  async delete(dto: BrandDeleteDto, operator: AuthUser) {
    const id = toDbId(dto.id);
    return runRowDelete<BrandRow>({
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
      inUseRaceMessage: BRAND_DELETE_RACE_MESSAGE,
      inUseMessage: () => BRAND_IN_USE_MESSAGE,
      loadBefore: (tx) => tx.brand.findUnique({ where: { id }, select: BRAND_ROW_SELECT }),
      snapshot: brandAuditSnapshot,
      inUseReason: async (tx, id) =>
        (await this.findInUseReasons([id], tx)).get(toWireId(id)) ?? null,
      deleteRow: async (tx, where) => (await tx.brand.deleteMany({ where })).count,
    });
  }

  async batchStatus(
    dto: BrandBatchStatusDto,
    operator: AuthUser,
  ): Promise<BatchStatusResult> {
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
    operator: AuthUser,
  ): Promise<BatchDeleteResult> {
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
      inUseRaceMessage: BRAND_BATCH_DELETE_RACE_MESSAGE,
      listNames: (ids) =>
        this.prisma.brand.findMany({
          where: { id: { in: ids } },
          select: { id: true, name: true },
        }),
      inUseReasons: (ids, tx) => this.findInUseReasons(ids, tx ?? this.prisma),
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
        .map((r) => [toWireId(r.brandId), BRAND_IN_USE_REASON]),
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
}
