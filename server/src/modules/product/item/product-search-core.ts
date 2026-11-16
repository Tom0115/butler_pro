import { Prisma } from '../../../generated/prisma-client/client.js';
import { parseKeywordQuery, splitKeywords, type KeywordPhrase } from '../../../common/utils/search-text.js';
import { phraseMatchSql, resolveKeywordBrandIds } from '../../../common/utils/brand-keyword.js';
import { relevanceOrderSql } from './product-rank-sql.js';
import { escapeLikePattern } from '../../../common/utils/like-escape.js';

export interface ProductSearchPlan {
  q: string;
  words: string[];
  phrases: KeywordPhrase[];
  rankExtra: { phrase: string; compact: string; codePrefixPattern: string };
}

export type ProductSearchPhase = 'precise' | 'fallback';

export function buildProductSearchPlan(keyword: string): ProductSearchPlan {
  const q = keyword.trim();
  const words = splitKeywords(keyword);
  const phrases = parseKeywordQuery(q);
  const first = phrases[0];
  return {
    q,
    words,
    phrases,
    rankExtra: {
      phrase: first?.raw ?? '',
      compact: first?.compact ?? '',
      codePrefixPattern: `${escapeLikePattern(first?.raw ?? '')}%`,
    },
  };
}

export async function buildProductSearchWhere(
  db: Pick<Prisma.TransactionClient, 'brand'>,
  plan: ProductSearchPlan,
  phase: ProductSearchPhase,
  baseConditions: Prisma.Sql[],
  alias = 'products',
): Promise<Prisma.Sql> {
  const conditions = [...baseConditions];
  if (phase === 'precise') {
    const needles = [...new Set(plan.phrases.flatMap((p) => [p.raw, p.compact]).filter(Boolean))];
    const brandIdsByNeedle = await resolveKeywordBrandIds(db, needles);
    for (const phrase of plan.phrases) {
      const brandIds = [
        ...new Set([
          ...(brandIdsByNeedle.get(phrase.raw) ?? []),
          ...(brandIdsByNeedle.get(phrase.compact) ?? []),
        ]),
      ];
      conditions.push(phraseMatchSql(alias, phrase, brandIds));
    }
  } else {
    const brandIdsByWord = await resolveKeywordBrandIds(db, plan.words);
    for (const word of plan.words) {
      conditions.push(phraseMatchSql(alias, { raw: word, compact: '' }, brandIdsByWord.get(word) ?? []));
    }
  }
  return conditions.length > 0 ? Prisma.join(conditions, ' AND ') : Prisma.sql`TRUE`;
}

export function buildProductSearchOrder(plan: ProductSearchPlan): Prisma.Sql {
  return relevanceOrderSql(plan.q, plan.words, plan.rankExtra);
}
