import {
  PRODUCT_PRICE_HISTORY_LIMIT,
  PRODUCT_STOCK_FILTER,
  PRODUCT_STATUS,
} from '@butler/api-contracts';
import type {
  PriceTarget,
  ProductDto,
  ProductListQuery,
  ProductPriceRefsQuery,
  ProductPriceRefsResult,
  ProductSuggestItemDto,
  ProductSuggestQuery,
  ProductSuggestResult,
} from '@butler/api-contracts';
import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { exactMoney, exactQuantity } from '@butler/money-kernel';
import { PrismaService } from '../../prisma/prisma.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { formatDateTime } from '../../../common/utils/date.js';
import { toDbId, toWireId } from '../../../common/utils/wire-id.js';
import {
  loadCategorySubtreeIds,
  type CategoryEdgeSource,
} from '../dictionaries/category-subtree.js';
import {
  buildProductSearchOrder,
  buildProductSearchPlan,
  buildProductSearchWhere,
  type ProductSearchPhase,
  type ProductSearchPlan,
} from './product-search.js';
import { PRODUCT_NOT_FOUND } from './product-guard.js';
import { loadProductDetailRow, toProductDto } from './product-row.js';

type QueryDb = Prisma.TransactionClient | PrismaService;

type PageRow = {
  id: bigint | null;
  code: string;
  name: string;
  aliases: string | null;
  categoryId: bigint | null;
  brandId: bigint | null;
  spec: string | null;
  unitId: bigint;
  salePrice: string;
  minStock: string | null;
  maxStock: string | null;
  status: string;
  version: number;
  remark: string | null;
  purchasePrice: string | null;
  createdAt: Date;
  categoryName: string | null;
  brandName: string | null;
  unitName: string | null;
  stockQty: string | null;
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

  private filterSqlConditions(
    query: Omit<ProductListQuery, 'page' | 'pageSize' | 'keywords'>,
    categoryIds: bigint[] | undefined,
  ): Prisma.Sql[] {
    const conditions: Prisma.Sql[] = [Prisma.sql`TRUE`];
    if (query.status) {
      conditions.push(Prisma.sql`status = ${query.status}::"ProductStatus"`);
    }
    if (query.brandId != null) {
      conditions.push(Prisma.sql`"brand_id" = ${toDbId(query.brandId)}`);
    }
    if (query.stock === PRODUCT_STOCK_FILTER.IN) {
      conditions.push(
        Prisma.sql`EXISTS (SELECT 1 FROM inventories i WHERE i.product_id = products.id AND i.qty > 0)`,
      );
    } else if (query.stock === PRODUCT_STOCK_FILTER.ZERO) {
      conditions.push(
        Prisma.sql`NOT EXISTS (SELECT 1 FROM inventories i WHERE i.product_id = products.id AND i.qty <> 0)`,
      );
    } else if (query.stock === PRODUCT_STOCK_FILTER.NEGATIVE) {
      conditions.push(
        Prisma.sql`EXISTS (SELECT 1 FROM inventories i WHERE i.product_id = products.id AND i.qty < 0)`,
      );
    }
    if (query.uncategorized) {
      conditions.push(Prisma.sql`"category_id" IS NULL`);
    } else if (categoryIds) {
      conditions.push(
        categoryIds.length === 0
          ? Prisma.sql`FALSE`
          : Prisma.sql`"category_id" IN (${Prisma.join(categoryIds)})`,
      );
    }
    return conditions;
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
    const fallback = await this.runSearchPhase(query, plan, 'fallback');
    if (fallback.total > 0 || plan.looseWords == null) return fallback;
    return this.runSearchPhase(query, plan, 'fallback-split');
  }

  private async runSearchPhase(
    query: ProductListQuery & { keywords: string },
    plan: ProductSearchPlan,
    phase: ProductSearchPhase,
  ) {
    return this.runIdQuery(
      async (_db, categoryIds) => {
        const base = this.filterSqlConditions(query, categoryIds);
        return buildProductSearchWhere(this.prisma, plan, phase, base, 'products');
      },
      buildProductSearchOrder(plan, phase),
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
             i.qty::text AS "stockQty",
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

type SuggestDb = Pick<Prisma.TransactionClient, '$queryRaw' | 'brand'>;

type SuggestRow = {
  id: bigint;
  code: string;
  name: string;
  spec: string | null;
  status: string;
  salePrice: string;
  purchasePrice: string | null;
  brandName: string | null;
  unitName: string | null;
  stockQty: string | null;
};

@Injectable()
export class ProductSuggestService {
  constructor(private readonly prisma: PrismaService) {}

  async suggest(query: ProductSuggestQuery): Promise<ProductSuggestResult> {
    const q = (query.keywords ?? '').trim();
    const limit = query.limit ?? 20;
    if (!q) return { list: [], hasMore: false };
    return this.suggestWith(this.prisma as unknown as SuggestDb, q, limit);
  }

  private async suggestWith(db: SuggestDb, q: string, limit: number): Promise<ProductSuggestResult> {
    const plan = buildProductSearchPlan(q);
    if (plan.words.length === 0 && plan.phrases.length === 0) {
      return { list: [], hasMore: false };
    }
    const rows = await this.queryPhase(db, plan, limit);
    const hasMore = rows.length > limit;
    const pageRows = rows.slice(0, limit);
    const list: ProductSuggestItemDto[] = pageRows.map((row) => ({
      id: toWireId(row.id),
      code: row.code,
      name: row.name,
      spec: row.spec,
      brandName: row.brandName,
      unitName: row.unitName ?? '',
      salePrice: exactMoney(row.salePrice),
      purchasePrice: row.purchasePrice == null ? null : exactMoney(row.purchasePrice),
      stockQty: row.stockQty == null ? '0.00' : exactQuantity(row.stockQty),
      status: row.status as ProductSuggestItemDto['status'],
    }));
    return { list, hasMore };
  }

  private async queryPhase(db: SuggestDb, plan: ProductSearchPlan, limit: number): Promise<SuggestRow[]> {
    const base = [Prisma.sql`status = ${PRODUCT_STATUS.ENABLED}::"ProductStatus"`];
    const whereSql = await buildProductSearchWhere(db, plan, 'precise', base, 'products');
    const orderSql = buildProductSearchOrder(plan);
    const preciseRows = await this.runQuery(db, whereSql, orderSql, limit);
    if (preciseRows.length > 0 || plan.phrases.length === 0 || plan.words.length === 0) {
      return preciseRows;
    }
    const fallbackWhere = await buildProductSearchWhere(db, plan, 'fallback', base, 'products');
    const fallbackRows = await this.runQuery(db, fallbackWhere, orderSql, limit);
    if (fallbackRows.length > 0 || plan.looseWords == null) return fallbackRows;
    const splitWhere = await buildProductSearchWhere(db, plan, 'fallback-split', base, 'products');
    return this.runQuery(db, splitWhere, buildProductSearchOrder(plan, 'fallback-split'), limit);
  }

  private runQuery(db: SuggestDb, whereSql: Prisma.Sql, orderSql: Prisma.Sql, limit: number): Promise<SuggestRow[]> {
    return db.$queryRaw<SuggestRow[]>`
      WITH matched AS (
        SELECT id, row_number() OVER (ORDER BY ${orderSql}) AS rn
        FROM products
        WHERE ${whereSql}
        ORDER BY ${orderSql}
        LIMIT ${limit + 1}
      )
      SELECT p.id, p.code, p.name, p.spec, p.status::text AS status,
             p.sale_price::text AS "salePrice",
             p.purchase_price::text AS "purchasePrice",
             b.name AS "brandName", u.name AS "unitName",
             i.qty::text AS "stockQty", m.rn
      FROM matched m
      JOIN products p ON p.id = m.id
      LEFT JOIN brands b ON b.id = p.brand_id
      LEFT JOIN units u ON u.id = p.unit_id
      LEFT JOIN inventories i ON i.product_id = p.id
      ORDER BY m.rn
    `;
  }
}
