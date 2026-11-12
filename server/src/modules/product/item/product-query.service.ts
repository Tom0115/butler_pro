import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { ERR, PRODUCT_PRICE_HISTORY_LIMIT, PRODUCT_STATUS, SALE_RETURN_STATUS, SALES_ORDER_STATUS } from '@butler/api-contracts';
import type { ProductDto, ProductListQuery } from '@butler/api-contracts';
import { PrismaService } from '../../prisma/prisma.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { loadCategorySubtreeIds, type CategoryEdgeSource } from '../../../common/utils/category-subtree.js';
import { formatDateTime } from '../../../common/utils/date.js';
import { dec, moneyText } from '../../../common/utils/money.js';
import { toWireId } from '../../../common/utils/wire-id.js';
import { parseKeywordQuery, splitKeywords, type KeywordPhrase } from '../../../common/utils/search-text.js';
import { phraseMatchSql, resolveKeywordBrandIds } from '../../../common/utils/brand-keyword.js';
import { escapeLikePattern } from '../../../common/utils/like-escape.js';
import { relevanceOrderSql } from './product-shared.js';
import { computeSaleAvg, saleAvgWindow } from './product-shared.js';
import { toProductDto, type ProductListRow } from './product-shared.js';
import { loadProductDetailRow } from './product-db.js';

type FilterStatus = NonNullable<ProductListQuery['status']>;

type ProductFilterCond =
  | { kind: 'status'; status: FilterStatus }
  | { kind: 'statusOrIds'; status: FilterStatus; ids: bigint[] }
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

    return this.prisma.$transaction(
      async (tx) => {
        const categoryIds = await this.resolveCategoryIds(query, tx);
        const where = this.buildFilterWhere(query, categoryIds);
        const rows = await tx.product.findMany({
          where,
          include: {
            category: { select: { name: true } },
            brand: { select: { name: true } },
          },
          orderBy: { id: 'desc' },
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
        });
        const total = await tx.product.count({ where });
        const assembled = await this.attachRefs(tx, rows);
        return { list: assembled.map((r) => toProductDto(r)), total };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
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
    const effectiveStatus =
      query.status ??
      (query.surface === 'picker' && query.includeDisabled !== true ? PRODUCT_STATUS.ENABLED : undefined);
    const selectedIds = (query.selectedIds ?? []).map((v) => BigInt(v));
    if (effectiveStatus) {
      if (selectedIds.length > 0) {
        conds.push({ kind: 'statusOrIds', status: effectiveStatus, ids: selectedIds });
      } else {
        conds.push({ kind: 'status', status: effectiveStatus });
      }
    }
    if (query.brandId != null) conds.push({ kind: 'brand', brandId: BigInt(query.brandId) });
    if (query.stock === 'in' || query.stock === 'zero' || query.stock === 'negative') {
      conds.push({ kind: 'stock', mode: query.stock });
    }
    if (query.uncategorized) conds.push({ kind: 'uncategorized' });
    else if (categoryIds) conds.push({ kind: 'categoryIn', categoryIds });
    return conds;
  }

  private buildFilterWhere(
    query: Omit<ProductListQuery, 'page' | 'pageSize' | 'keywords'>,
    categoryIds: bigint[] | undefined,
  ): Prisma.ProductWhereInput {
    const and = this.buildFilterConds(query, categoryIds).map((c) => this.toPrismaWhereCond(c));
    return and.length > 0 ? { AND: and } : {};
  }

  private toPrismaWhereCond(c: ProductFilterCond): Prisma.ProductWhereInput {
    switch (c.kind) {
      case 'status':
        return { status: c.status };
      case 'statusOrIds':
        return { OR: [{ status: c.status }, { id: { in: c.ids } }] };
      case 'brand':
        return { brandId: c.brandId };
      case 'stock':
        if (c.mode === 'in') return { inventory: { qty: { gt: 0 } } };
        if (c.mode === 'zero') return { OR: [{ inventory: null }, { inventory: { qty: { equals: 0 } } }] };
        return { inventory: { qty: { lt: 0 } } };
      case 'uncategorized':
        return { categoryId: null };
      case 'categoryIn':
        return { categoryId: { in: c.categoryIds } };
      default:
        return {};
    }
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
      case 'statusOrIds':
        return Prisma.sql`(status::text = ${c.status} OR id IN (${Prisma.join(c.ids)}))`;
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
      tx: Prisma.TransactionClient,
      categoryIds: bigint[] | undefined,
    ) => Prisma.Sql | Promise<Prisma.Sql>,
    orderSql: Prisma.Sql,
    query: ProductListQuery,
  ) {
    return this.prisma.$transaction(
      async (tx) => {
        const categoryIds = await this.resolveCategoryIds(query, tx);
        const whereSql = await buildWhere(tx, categoryIds);
        const idRows = await tx.$queryRaw<Array<{ id: bigint }>>`
          SELECT id FROM products
          WHERE ${whereSql}
          ORDER BY ${orderSql}
          LIMIT ${query.pageSize} OFFSET ${(query.page - 1) * query.pageSize}
        `;
        const countRows = await tx.$queryRaw<Array<{ count: bigint }>>`
          SELECT COUNT(*)::bigint AS count FROM products WHERE ${whereSql}
        `;

        const ids = idRows.map((r) => r.id);
        const rows = ids.length
          ? await this.attachRefs(
              tx,
              await tx.product.findMany({
                where: { id: { in: ids } },
                include: {
                  category: { select: { name: true } },
                  brand: { select: { name: true } },
                },
              }),
            )
          : [];
        const byId = new Map(rows.map((r) => [r.id, r]));
        return {
          list: ids
            .map((id) => byId.get(id))
            .filter((r) => r != null)
            .map((r) => toProductDto(r)),
          total: Number(countRows[0]?.count ?? 0),
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }

  private async attachRefs(
    tx: Prisma.TransactionClient,
    rows: Array<{ id: bigint; unitId: bigint }>,
  ): Promise<ProductListRow[]> {
    if (rows.length === 0) return [];
    const unitIds = [...new Set(rows.map((r) => r.unitId))];
    const ids = rows.map((r) => r.id);
    const units = await tx.unit.findMany({
      where: { id: { in: unitIds } },
      select: { id: true, name: true },
    });
    const invs = await tx.inventory.findMany({
      where: { productId: { in: ids } },
      select: { productId: true, qty: true },
    });
    const unitById = new Map(units.map((u) => [u.id.toString(), u.name]));
    const qtyById = new Map(invs.map((i) => [i.productId.toString(), i.qty]));
    return rows.map((r) => ({
      ...r,
      unit: { name: unitById.get(r.unitId.toString()) ?? '' },
      inventory: qtyById.has(r.id.toString()) ? { qty: qtyById.get(r.id.toString())! } : null,
    })) as unknown as ProductListRow[];
  }

  async detail(id: bigint): Promise<ProductDto> {
    const row = await this.prisma.$transaction(
      (tx) => loadProductDetailRow(tx, id),
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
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
      const exists = await this.prisma.product.findUnique({ where: { id: productId }, select: { id: true } });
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

  async saleAvg(id: number) {
    const { start, end } = saleAvgWindow(new Date());
    const product = await this.prisma.product.findUnique({
      where: { id: BigInt(id) },
      select: { salePrice: true },
    });
    if (!product) {
      throw new BizException(ERR.PRODUCT.NOT_FOUND, '商品不存在或已被删除');
    }
    const [salesAgg, returnAgg] = await this.prisma.$transaction(
      [
        this.prisma.salesOrderItem.aggregate({
          _sum: { qty: true, amount: true },
          where: {
            productId: BigInt(id),
            salesOrder: { status: SALES_ORDER_STATUS.COMPLETED, saleDate: { gte: start, lte: end } },
          },
        }),
        this.prisma.saleReturnItem.aggregate({
          _sum: { qty: true, amount: true },
          where: {
            productId: BigInt(id),
            returnOrder: { status: SALE_RETURN_STATUS.COMPLETED, returnDate: { gte: start, lte: end } },
          },
        }),
      ],
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
    const salesQty = dec((salesAgg._sum.qty ?? 0).toString());
    const salesAmount = dec((salesAgg._sum.amount ?? 0).toString());
    const returnQty = dec((returnAgg._sum.qty ?? 0).toString());
    const returnAmount = dec((returnAgg._sum.amount ?? 0).toString());
    const netQty = salesQty.minus(returnQty);
    const netAmount = salesAmount.minus(returnAmount);
    const returnRate = salesQty.gt(0) ? returnQty.div(salesQty).times(100).toDecimalPlaces(2) : dec('0');
    return {
      ...computeSaleAvg({
        totalAmount: netAmount.toString(),
        totalQty: netQty.toString(),
        salePrice: product.salePrice.toString(),
      }),
      salePrice: moneyText(product.salePrice.toString()),
      returnQty: moneyText(returnQty.toString()),
      returnRate: returnRate.isZero() ? '0.00' : returnRate.toFixed(2),
    };
  }
}
