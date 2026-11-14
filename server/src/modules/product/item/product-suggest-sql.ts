import { Prisma } from '../../../generated/prisma-client/client.js';
import { PRODUCT_STATUS } from '@butler/api-contracts';
import type { KeywordPhrase } from '../../../common/utils/search-text.js';
import { phraseMatchSql } from '../../../common/utils/brand-keyword.js';

function enabledCondition(): Prisma.Sql {
  return Prisma.sql`status::text = ${PRODUCT_STATUS.ENABLED}`;
}

export function buildSuggestPreciseWhere(
  phrases: readonly KeywordPhrase[],
  brandIdsByNeedle: ReadonlyMap<string, bigint[]>,
): Prisma.Sql {
  const conditions: Prisma.Sql[] = [enabledCondition()];
  for (const phrase of phrases) {
    const brandIds = [
      ...new Set([
        ...(brandIdsByNeedle.get(phrase.raw) ?? []),
        ...(brandIdsByNeedle.get(phrase.compact) ?? []),
      ]),
    ];
    conditions.push(phraseMatchSql('products', phrase, brandIds));
  }
  return Prisma.join(conditions, ' AND ');
}

export function buildSuggestKeywordsWhere(
  words: readonly string[],
  brandIdsByWord: ReadonlyMap<string, bigint[]>,
): Prisma.Sql {
  const conditions: Prisma.Sql[] = [enabledCondition()];
  for (const word of words) {
    conditions.push(phraseMatchSql('products', { raw: word, compact: '' }, brandIdsByWord.get(word) ?? []));
  }
  return Prisma.join(conditions, ' AND ');
}
