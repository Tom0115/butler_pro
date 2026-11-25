import { Prisma } from '../../generated/prisma-client/client.js';
import { containsPattern, prefixPattern } from './like-escape.js';
import { normalizeForDup } from './name-dup.js';
import type { KeywordPhrase } from './search-text.js';

export function keywordTokenConds(units: KeywordPhrase[]): Prisma.Sql[] {
  return units.map(
    (unit) => Prisma.sql`search_token LIKE ${containsPattern(unit.compact || unit.raw)}`,
  );
}

export function nameRankSql(keyword: string): Prisma.Sql | null {
  if (!keyword) return null;
  const exact = normalizeForDup(keyword);
  return Prisma.sql`(CASE WHEN name_norm = ${exact} THEN 0 WHEN name_norm LIKE ${prefixPattern(exact)} THEN 1 ELSE 2 END)`;
}
