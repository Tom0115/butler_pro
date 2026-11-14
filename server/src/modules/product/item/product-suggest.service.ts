import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma-client/client.js';
import type {
  ProductSuggestItem,
  ProductSuggestQuery,
  ProductSuggestResult,
} from '@butler/api-contracts';
import { PrismaService } from '../../prisma/prisma.service.js';
import { moneyText, qtyText } from '../../../common/utils/money.js';
import { escapeLikePattern } from '../../../common/utils/like-escape.js';
import {
  parseKeywordQuery,
  splitKeywords,
  type KeywordPhrase,
} from '../../../common/utils/search-text.js';
import { resolveKeywordBrandIds } from '../../../common/utils/brand-keyword.js';
import { relevanceOrderSql } from './product-rank-sql.js';
import { buildSuggestKeywordsWhere, buildSuggestPreciseWhere } from './product-suggest-sql.js';
import { toWireId } from '../../../common/utils/wire-id.js';

type SuggestDb = Pick<Prisma.TransactionClient, '$queryRaw' | 'product' | 'brand'>;

@Injectable()
export class ProductSuggestService {
  constructor(private readonly prisma: PrismaService) {}

  async suggest(query: ProductSuggestQuery): Promise<ProductSuggestResult> {
    const q = (query.keywords ?? '').trim();
    const limit = query.limit ?? 20;
    if (!q) return { list: [], hasMore: false };

    return this.suggestWith(this.prisma, q, limit);
  }

  private async suggestWith(
    db: SuggestDb,
    q: string,
    limit: number,
  ): Promise<ProductSuggestResult> {
        const words = splitKeywords(q);
        const phrases = parseKeywordQuery(q);
        if (words.length === 0 && phrases.length === 0) return { list: [], hasMore: false };
        const first = phrases[0];
        const rankExtra = {
          phrase: first?.raw ?? '',
          compact: first?.compact ?? '',
          codePrefixPattern: `${escapeLikePattern(first?.raw ?? '')}%`,
        };

        let ids = await this.queryIds(db, q, words, phrases, limit, rankExtra);

        if (ids.length === 0 && phrases.length > 0 && words.length > 0) {
          ids = await this.queryFallbackIds(db, q, words, limit, rankExtra);
        }

        const hasMore = ids.length > limit;
        const pageIds = ids.slice(0, limit);
        const rows = pageIds.length
          ? await db.product.findMany({
              where: { id: { in: pageIds } },
              select: {
                id: true,
                code: true,
                name: true,
                spec: true,
                status: true,
                salePrice: true,
                purchasePrice: true,
                brand: { select: { name: true } },
                unit: { select: { name: true } },
                inventory: { select: { qty: true } },
              },
            })
          : [];
        const byId = new Map(rows.map((row) => [String(row.id), row]));
        const list: ProductSuggestItem[] = pageIds
          .map((id) => byId.get(String(id)))
          .filter((row): row is NonNullable<typeof row> => row != null)
          .map((row) => ({
            id: toWireId(row.id),
            code: row.code,
            name: row.name,
            spec: row.spec,
            brandName: row.brand?.name ?? null,
            unitName: row.unit.name,
            salePrice: moneyText(row.salePrice.toString()),
            purchasePrice: row.purchasePrice == null ? null : moneyText(row.purchasePrice.toString()),
            qty: row.inventory ? qtyText(row.inventory.qty) : '0.00',
            status: row.status,
          }));
        return { list, hasMore };
  }

  private async queryIds(
    db: SuggestDb,
    q: string,
    words: string[],
    phrases: KeywordPhrase[],
    limit: number,
    rankExtra: { phrase: string; compact: string; codePrefixPattern: string },
  ): Promise<bigint[]> {
    let whereSql: Prisma.Sql;
    if (phrases.length > 0) {
      const needles = [...new Set(phrases.flatMap((p) => [p.raw, p.compact]).filter(Boolean))];
      const brandIdsByNeedle = await resolveKeywordBrandIds(db, needles);
      whereSql = buildSuggestPreciseWhere(phrases, brandIdsByNeedle);
    } else {
      whereSql = buildSuggestKeywordsWhere(words, new Map());
    }
    const rows = await db.$queryRaw<Array<{ id: bigint }>>`
      SELECT id FROM products WHERE ${whereSql}
      ORDER BY ${relevanceOrderSql(q, words, rankExtra)}
      LIMIT ${limit + 1}
    `;
    return rows.map((row) => row.id);
  }

  private async queryFallbackIds(
    db: SuggestDb,
    q: string,
    words: string[],
    limit: number,
    rankExtra: { phrase: string; compact: string; codePrefixPattern: string },
  ): Promise<bigint[]> {
    const brandIdsByWord = await resolveKeywordBrandIds(db, words);
    const whereSql = buildSuggestKeywordsWhere(words, brandIdsByWord);
    const rows = await db.$queryRaw<Array<{ id: bigint }>>`
      SELECT id FROM products WHERE ${whereSql}
      ORDER BY ${relevanceOrderSql(q, words, rankExtra)}
      LIMIT ${limit + 1}
    `;
    return rows.map((row) => row.id);
  }
}