import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { ERR, PRODUCT_PRICE_HISTORY_LIMIT } from '@butler/api-contracts';
import type { ProductDto, ProductListQuery } from '@butler/api-contracts';
import { PrismaService } from '../../prisma/prisma.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { loadCategorySubtreeIds, type CategoryEdgeSource } from '../../../common/utils/category-subtree.js';
import { formatDateTime } from '../../../common/utils/date.js';
import { moneyText } from '../../../common/utils/money.js';
import { toWireId } from '../../../common/utils/wire-id.js';
import { parseKeywordQuery, splitKeywords, type KeywordPhrase } from '../../../common/utils/search-text.js';
import { phraseMatchSql, resolveKeywordBrandIds } from '../../../common/utils/brand-keyword.js';
import { escapeLikePattern } from '../../../common/utils/like-escape.js';
import { relevanceOrderSql } from './product-rank-sql.js';
import { toProductDto, type ProductListRow } from './product-shared.js';
import { loadProductDetailRow } from './product-db.js';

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

type FilterStatus = NonNullable<ProductListQuery['status']>;

type ProductFilterCond =
  | { kind: 'status'; status: FilterStatus }
  | { kind: 'brand'; brandId: bigint }
  | { kind: 'stock'; mode: 'in' | 'zero' | 'negative' }
  | { kind: 'uncategorized' }
  | { kind: 'categoryIn'; categoryIds: bigint[] };

@Injectable()
export class ProductQueryService {
  constructor(private readonly prisma: PrismaService) {}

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
      return loadCategorySubtreeIds(source, BigInt(query.categoryId));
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
    if (query.brandId != null) conds.push({ kind: 'brand', brandId: BigInt(query.brandId) });
    if (query.stock === 'in' || query.stock === 'zero' || query.stock === 'negative') {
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
        return Prisma.sql`status::text = ${c.status}`;
      case 'brand':
        return Prisma.sql`"brand_id" = ${c.brandId}`;
      case 'stock':
        if (c.mode === 'in') {
          return Prisma.sql`EXISTS (SELECT 1 FROM inventories i WHERE i.product_id = products.id AND i.qty > 0)`;
        }
        if (c.mode === 'zero') {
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

  private buildKeywordsWhere(
    query: Omit<ProductListQuery, 'page' | 'pageSize'> & { keywords: string },
    categoryIds: bigint[] | undefined,
    brandIdsByWord: Map<string, bigint[]>,
  ): Prisma.Sql {
    const words = splitKeywords(query.keywords);
    const conditions = this.filterSqlConditions(query, categoryIds);
    for (const w of words) {
      conditions.push(phraseMatchSql('products', { raw: w, compact: '' }, brandIdsByWord.get(w) ?? []));
    }
    return Prisma.join(conditions, ' AND ');
  }

  private buildPreciseWhere(
    query: Omit<ProductListQuery, 'page' | 'pageSize'> & { keywords: string },
    categoryIds: bigint[] | undefined,
    phrases: KeywordPhrase[],
    brandIdsByNeedle: Map<string, bigint[]>,
  ): Prisma.Sql {
    const conditions = this.filterSqlConditions(query, categoryIds);
    for (const p of phrases) {
      const brandIds = [
        ...new Set([...(brandIdsByNeedle.get(p.raw) ?? []), ...(brandIdsByNeedle.get(p.compact) ?? [])]),
      ];
      conditions.push(phraseMatchSql('products', p, brandIds));
    }
    return Prisma.join(conditions, ' AND ');
  }

  private async searchWithOrder(query: ProductListQuery & { keywords: string }) {
    const q = query.keywords.trim();
    const words = splitKeywords(query.keywords);
    const phrases = parseKeywordQuery(q);
    const first = phrases[0];
    const rankExtra = {
      phrase: first?.raw ?? '',
      compact: first?.compact ?? '',
      codePrefixPattern: `${escapeLikePattern(first?.raw ?? '')}%`,
    };

    if (phrases.length > 0) {
      const needles = [...new Set(phrases.flatMap((p) => [p.raw, p.compact]).filter(Boolean))];
      const precise = await this.runIdQuery(
        async (tx, categoryIds) => {
          const brandIdsByNeedle = await resolveKeywordBrandIds(tx, needles);
          return this.buildPreciseWhere(query, categoryIds, phrases, brandIdsByNeedle);
        },
        relevanceOrderSql(q, words, rankExtra),
        query,
      );
      if (precise.total > 0) return precise;

      if (words.length === 0) return precise;
    }

    return this.runIdQuery(
      async (tx, categoryIds) => {
        const brandIdsByWord = await resolveKeywordBrandIds(tx, words);
        return this.buildKeywordsWhere(query, categoryIds, brandIdsByWord);
      },
      relevanceOrderSql(q, words, rankExtra),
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
    const categoryIds = await this.resolveCategoryIds(query, this.prisma);
    const whereSql = await buildWhere(this.prisma, categoryIds);
    const offset = (query.page - 1) * query.pageSize;
    const rows = await this.prisma.$queryRaw<PageRow[]>`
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

  async priceHistory(id: number) {
    const productId = BigInt(id);
    const rows = await this.prisma.productPriceHistory.findMany({
      where: { productId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: PRODUCT_PRICE_HISTORY_LIMIT + 1,
    });

    if (!rows.length) {
      const exists = await this.prisma.product.findUnique({
        where: { id: productId },
        select: { id: true },
      });
      if (!exists) {
        throw new BizException(ERR.PRODUCT.NOT_FOUND, '商品不存在或已被删除');
      }
    }
    return {
      list: rows.slice(0, PRODUCT_PRICE_HISTORY_LIMIT).map((r) => ({
        id: toWireId(r.id),
        target: r.target,
        fromPrice: r.fromPrice != null ? moneyText(r.fromPrice.toString()) : null,

        toPrice: r.toPrice != null ? moneyText(r.toPrice.toString()) : null,
        username: r.username,
        createdAt: formatDateTime(r.createdAt),
      })),
      hasMore: rows.length > PRODUCT_PRICE_HISTORY_LIMIT,
    };
  }

}
