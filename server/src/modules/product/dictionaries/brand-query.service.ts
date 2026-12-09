import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { toWireId, toDbId } from '../../../common/utils/wire-id.js';
import type { BrandDto, BrandIdDto, BrandListQuery } from '@butler/api-contracts';
import { PrismaService } from '../../../common/prisma/prisma.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { pagedListSql } from '../../../common/db/page-query.js';
import {
  buildProductSearchPlan,
  buildProductSearchWhere,
  relevanceOrderSql,
  type ProductSearchPhase,
  type ProductSearchPlan,
} from '../../../common/search/engine.js';
import {
  BRAND_IN_USE_REASON,
  BRAND_NOT_FOUND,
  BRAND_ROW_SELECT,
  brandListConditions,
  nextBrandSearchPhase,
  toBrandDto,
  type BrandSearchPhaseOutcome,
} from './brand-plan.js';

const BRAND_PAGE_SELECT = Prisma.sql`id, name, status::text AS status, remark, created_at AS "createdAt", version, name_norm, search_text`;

type BrandPageRow = {
  id: bigint | null;
  name: string;
  status: string;
  remark: string | null;
  createdAt: Date;
  version: number;
  total: bigint;
};

type BrandListPage = { list: BrandDto[]; total: number };

@Injectable()
export class BrandQueryService {
  constructor(private readonly prisma: PrismaService) {}

  async list(query: BrandListQuery): Promise<BrandListPage> {
    const base = brandListConditions(query);
    const keyword = query.keyword ?? '';
    if (!keyword.trim()) return this.fetchPage(base, null, query);

    const plan = buildProductSearchPlan(keyword);
    const executed: BrandSearchPhaseOutcome[] = [];
    let page: BrandListPage | null = null;
    for (;;) {
      const phase = nextBrandSearchPhase(plan, executed);
      if (phase == null) return page!;
      const result = await this.fetchPage(base, { plan, phase }, query);
      executed.push({ phase, total: result.total });
      page = result;
    }
  }

  private async fetchPage(
    base: Prisma.Sql[],
    search: { plan: ProductSearchPlan; phase: ProductSearchPhase } | null,
    query: BrandListQuery,
  ): Promise<BrandListPage> {
    const kw = search
      ? await buildProductSearchWhere(this.prisma, search.plan, search.phase, base, 'brands', {
          brandSurface: false,
        })
      : null;
    const whereSql = kw ?? Prisma.join(base, ' AND ');
    const order = search
      ? relevanceOrderSql(
          search.plan.q,
          search.phase === 'fallback-split' ? (search.plan.looseWords ?? search.plan.words) : search.plan.words,
          undefined,
          { specSurface: false },
        )
      : Prisma.sql`id DESC`;

    const rows = await this.prisma.$queryRaw<BrandPageRow[]>(
      pagedListSql({
        select: BRAND_PAGE_SELECT,
        from: Prisma.sql`brands`,
        where: whereSql,
        orderBy: order,
        outerOrderBy: search ? order : Prisma.sql`p.id DESC`,
        pageSize: query.pageSize,
        offset: (query.page - 1) * query.pageSize,
      }),
    );
    const total = Number(rows[0]?.total ?? 0);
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

  async findInUseReasons(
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
}
