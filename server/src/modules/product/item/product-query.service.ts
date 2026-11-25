import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { PRODUCT_PRICE_HISTORY_LIMIT, PRODUCT_STOCK_FILTER } from '@butler/api-contracts';
import type { PriceTarget, ProductDto, ProductListQuery, ProductPriceRefsQuery, ProductPriceRefsResult, ProductStockFilter } from '@butler/api-contracts';
import { PrismaService } from '../../prisma/prisma.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { loadCategorySubtreeIds, type CategoryEdgeSource } from '../dictionaries/category-subtree.js';
import { formatDateTime } from '../../../common/utils/date.js';
import { exactMoney } from '@butler/money-kernel';
import { toWireId, toDbId } from '../../../common/utils/wire-id.js';
import { buildProductSearchPlan, buildProductSearchOrder, buildProductSearchWhere, type ProductSearchPlan } from './product-search-core.js';
import { toProductDto, type ProductListRow } from './product-shared.js';
import { loadProductDetailRow } from './product-db.js';
import { PRODUCT_NOT_FOUND } from './product-reference.js';

type QueryDb = Prisma.TransactionClient | PrismaService;

type PageRow = {
  id: bigint | null;
  code: string | null;
  name: string | null;
  aliases: string | null;
  categoryId: bigint | null;
  brandId: bigint | null;
  spec: string | null;
  unitId: bigint | null;
  salePrice: string | null;
  minStock: string | null;
  maxStock: string | null;
  status: string | null;
  version: number | null;
  remark: string | null;
  purchasePrice: string | null;
  createdAt: Date | null;
  categoryName: string | null;
  brandName: string | null;
  unitName: string | null;
  qty: string | null;
  totalCount: bigint | number;
};

type PriceHistoryRow = {
  productExists: boolean;
  id: bigint | null;
  target: PriceTarget;
  fromPrice: string | null;
  toPrice: string | null;
  username: string | null;
  createdAt: Date;
};

type FilterStatus = NonNullable<ProductListQuery['status']>;

type ProductFilterCond =
  | { kind: 'status'; status: FilterStatus }
  | { kind: 'brand'; brandId: bigint }
  | { kind: 'stock'; mode: ProductStockFilter }
  | { kind: 'uncategorized' }
  | { kind: 'categoryIn'; categoryIds: bigint[] };

@Injectable()
export class ProductQueryService {
  constructor(private readonly prisma: PrismaService) {}

  async priceRefs(query: ProductPriceRefsQuery): Promise<ProductPriceRefsResult> {
    const ids = [...new Set(query.productIds.map((id) => toDbId(id)))];
    const rows = await this.prisma.product.findMany({
      where: { id: { in: ids } },
      select: { id: true, salePrice: true, purchasePrice: true },
    });
    return {
      list: rows.map((row) => ({
        productId: toWireId(row.id),
        salePrice: exactMoney(row.salePrice),
        purchasePrice: row.purchasePrice == null ? null : exactMoney(row.purchasePrice),
      })),
    };
  }

  async list(query: ProductListQuery) {
    if (query.keywords?.trim()) {
      return this.searchWithOrder({ ...query, keywords: query.keywords });
    }

    return this.runIdQuery(
      (_tx, categoryIds) =>
        Prisma.join(this.filterSqlConditions(query, categoryIds), ' AND '),
      Prisma.sql`id DESC`,
      query,
    );
  }

  private async resolveCategoryIds(
    query: Pick<ProductListQuery, 'categoryId' | 'uncategorized'>,
    source: CategoryEdgeSource = this.prisma,
  ): Promise<bigint[] | undefined> {
    if (!query.uncategorized && query.categoryId != null) {
      return loadCategorySubtreeIds(source, toDbId(query.categoryId));
    }
    return undefined;
  }

  private buildFilterConds(
    query: Omit<ProductListQuery, 'page' | 'pageSize' | 'keywords'>,
    categoryIds: bigint[] | undefined,
  ): ProductFilterCond[] {
    const conds: ProductFilterCond[] = [];
    if (query.status) {
      conds.push({ kind: 'status', status: query.status });
    }
    if (query.brandId != null) conds.push({ kind: 'brand', brandId: toDbId(query.brandId) });
    if (
      query.stock === PRODUCT_STOCK_FILTER.IN ||
      query.stock === PRODUCT_STOCK_FILTER.ZERO ||
      query.stock === PRODUCT_STOCK_FILTER.NEGATIVE
    ) {
      conds.push({ kind: 'stock', mode: query.stock });
    }
    if (query.uncategorized) conds.push({ kind: 'uncategorized' });
    else if (categoryIds) conds.push({ kind: 'categoryIn', categoryIds });
    return conds;
  }

  private filterSqlConditions(
    query: Omit<ProductListQuery, 'page' | 'pageSize' | 'keywords'>,
    categoryIds: bigint[] | undefined,
  ): Prisma.Sql[] {
    const conditions: Prisma.Sql[] = [Prisma.sql`TRUE`];
    for (const c of this.buildFilterConds(query, categoryIds)) {
      conditions.push(this.toSqlCondition(c));
    }
    return conditions;
  }

  private toSqlCondition(c: ProductFilterCond): Prisma.Sql {
    switch (c.kind) {
      case 'status':
        return Prisma.sql`status = ${c.status}::"ProductStatus"`;
      case 'brand':
        return Prisma.sql`"brand_id" = ${c.brandId}`;
      case 'stock':
        if (c.mode === PRODUCT_STOCK_FILTER.IN) {
          return Prisma.sql`EXISTS (SELECT 1 FROM inventories i WHERE i.product_id = products.id AND i.qty > 0)`;
        }
        if (c.mode === PRODUCT_STOCK_FILTER.ZERO) {
          return Prisma.sql`NOT EXISTS (SELECT 1 FROM inventories i WHERE i.product_id = products.id AND i.qty <> 0)`;
        }
        return Prisma.sql`EXISTS (SELECT 1 FROM inventories i WHERE i.product_id = products.id AND i.qty < 0)`;
      case 'uncategorized':
        return Prisma.sql`"category_id" IS NULL`;
      case 'categoryIn':
        return c.categoryIds.length === 0
          ? Prisma.sql`FALSE`
          : Prisma.sql`"category_id" IN (${Prisma.join(c.categoryIds)})`;
      default:
        return Prisma.sql`TRUE`;
    }
  }

  private async searchWithOrder(query: ProductListQuery & { keywords: string }) {
    const plan = buildProductSearchPlan(query.keywords);
    if (plan.phrases.length === 0 && plan.words.length === 0) {
      return { list: [], total: 0 };
    }
    if (plan.phrases.length > 0) {
      const precise = await this.runSearchPhase(query, plan, 'precise');
      if (precise.total > 0) return precise;
      if (plan.words.length === 0) return precise;
    }
    return this.runSearchPhase(query, plan, 'fallback');
  }

  private async runSearchPhase(
    query: ProductListQuery & { keywords: string },
    plan: ProductSearchPlan,
    phase: 'precise' | 'fallback',
  ) {
    return this.runIdQuery(
      async (_db, categoryIds) => {
        const base = this.filterSqlConditions(query, categoryIds);
        return buildProductSearchWhere(this.prisma, plan, phase, base, 'products');
      },
      buildProductSearchOrder(plan),
      query,
    );
  }

  private async runIdQuery(
    buildWhere: (
      db: QueryDb,
      categoryIds: bigint[] | undefined,
    ) => Prisma.Sql | Promise<Prisma.Sql>,
    orderSql: Prisma.Sql,
    query: ProductListQuery,
  ) {
    const tx = this.prisma;
    const categoryIds = await this.resolveCategoryIds(query, tx);
    const whereSql = await buildWhere(tx, categoryIds);
    const offset = (query.page - 1) * query.pageSize;
    const rows = await tx.$queryRaw<PageRow[]>`
      WITH matched AS (
        SELECT * FROM products WHERE ${whereSql}
      ),
      page AS (
        SELECT id, row_number() OVER (ORDER BY ${orderSql}) AS rn
        FROM matched
        ORDER BY ${orderSql}
        LIMIT ${query.pageSize} OFFSET ${offset}
      ),
      total AS (
        SELECT count(*)::bigint AS total FROM matched
      )
      SELECT p.id, p.code, p.name, p.aliases,
             p.category_id AS "categoryId",
             p.brand_id AS "brandId",
             p.spec,
             p.unit_id AS "unitId",
             p.sale_price::text AS "salePrice",
             p.min_stock::text AS "minStock",
             p.max_stock::text AS "maxStock",
             p.status::text AS "status",
             p.version,
             p.remark,
             p.purchase_price::text AS "purchasePrice",
             p.created_at AS "createdAt",
             c.name AS "categoryName",
             b.name AS "brandName",
             u.name AS "unitName",
             i.qty::text AS "qty",
             t.total AS "totalCount"
      FROM total t
      LEFT JOIN page ON TRUE
      LEFT JOIN products p ON p.id = page.id
      LEFT JOIN categories c ON c.id = p.category_id
      LEFT JOIN brands b ON b.id = p.brand_id
      LEFT JOIN units u ON u.id = p.unit_id
      LEFT JOIN inventories i ON i.product_id = p.id
      ORDER BY page.rn
    `;
    const total = Number(rows[0]?.totalCount ?? 0);
    const list = rows
      .filter((row): row is PageRow & { id: bigint } => row.id != null)
      .map((row) => ({
        id: row.id,
        code: row.code,
        name: row.name,
        aliases: row.aliases,
        categoryId: row.categoryId,
        brandId: row.brandId,
        spec: row.spec,
        unitId: row.unitId,
        salePrice: row.salePrice,
        minStock: row.minStock,
        maxStock: row.maxStock,
        status: row.status,
        version: row.version,
        remark: row.remark,
        purchasePrice: row.purchasePrice,
        createdAt: row.createdAt,
        category: row.categoryName == null ? null : { name: row.categoryName },
        brand: row.brandName == null ? null : { name: row.brandName },
        unit: { name: row.unitName ?? '' },
        inventory: row.qty == null ? null : { qty: row.qty },
      } as unknown as ProductListRow))
      .map((row) => toProductDto(row));
    return { list, total };
  }

  async detail(id: bigint): Promise<ProductDto> {
    const row = await loadProductDetailRow(this.prisma, id);
    return toProductDto(row);
  }

  async priceHistory(id: string) {
    const productId = toDbId(id);
    const limit = PRODUCT_PRICE_HISTORY_LIMIT;
    const rows = await this.prisma.$queryRaw<PriceHistoryRow[]>`
      WITH history AS (
        SELECT id, target::text AS target, from_price::text AS "fromPrice",
               to_price::text AS "toPrice", username, created_at AS "createdAt"
        FROM product_price_history
        WHERE product_id = ${productId}
        ORDER BY created_at DESC, id DESC
        LIMIT ${limit + 1}
      ),
      existence AS (
        SELECT EXISTS (SELECT 1 FROM products WHERE id = ${productId}) AS "productExists"
      )
      SELECT e."productExists", h.id, h.target, h."fromPrice", h."toPrice", h.username, h."createdAt"
      FROM existence e LEFT JOIN history h ON TRUE
      ORDER BY h."createdAt" DESC NULLS LAST, h.id DESC
    `;
    if (!(rows[0]?.productExists ?? false)) {
      throw new BizException(PRODUCT_NOT_FOUND.code, PRODUCT_NOT_FOUND.message);
    }
    const items = rows.filter((r): r is PriceHistoryRow & { id: bigint } => r.id != null);
    return {
      list: items.slice(0, limit).map((r) => ({
        id: toWireId(r.id),
        target: r.target,
        fromPrice: r.fromPrice != null ? exactMoney(r.fromPrice) : null,
        toPrice: r.toPrice != null ? exactMoney(r.toPrice) : null,
        username: r.username,
        createdAt: formatDateTime(r.createdAt),
      })),
      hasMore: items.length > limit,
    };
  }

}