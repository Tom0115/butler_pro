import { Prisma } from '../../generated/prisma-client/client.js';
import { escapeLikePattern } from './like-escape.js';
import { parseKeywordQuery, splitKeywords } from './search-text.js';




export type BrandKeywordDb = Pick<Prisma.TransactionClient, 'brand'>;


export type PhraseForms = { raw: string; compact: string };


export type KeywordUnit = PhraseForms;

export type KeywordPlan = { precise: KeywordUnit[]; fallback: KeywordUnit[] };


export function planKeyword(input: string): KeywordPlan {
  return {
    precise: parseKeywordQuery(input),
    fallback: splitKeywords(input).map((w) => ({ raw: w, compact: '' })),
  };
}


export function unitNeedles(unit: KeywordUnit): string[] {
  return unit.compact && unit.compact !== unit.raw ? [unit.raw, unit.compact] : [unit.raw];
}


export async function resolveBrandIds(db: BrandKeywordDb, word: string): Promise<bigint[]> {
  const rows = await db.brand.findMany({
    where: { searchToken: { contains: escapeLikePattern(word) } },
    select: { id: true },
  });
  return rows.map((r) => r.id);
}


export async function resolveKeywordBrandIds(
  db: BrandKeywordDb,
  words: readonly string[],
): Promise<Map<string, bigint[]>> {
  const unique = [...new Set(words)];
  const result = new Map<string, bigint[]>(unique.map((w) => [w, []]));
  if (unique.length === 0) return result;
  const rows = await db.brand.findMany({
    where: { OR: unique.map((w) => ({ searchToken: { contains: escapeLikePattern(w) } })) },
    select: { id: true, searchToken: true },
  });
  for (const w of unique) {
    const bucket = result.get(w)!;
    for (const r of rows) {
      if (r.searchToken.includes(w)) bucket.push(r.id);
    }
  }
  return result;
}


export function productBrandPhraseMatch(unit: KeywordUnit, brandIds: bigint[]): Prisma.ProductWhereInput {
  const parts: Prisma.ProductWhereInput[] = unitNeedles(unit).map((n) => ({ searchText: { contains: n } }));
  if (brandIds.length > 0) parts.push({ brandId: { in: brandIds } });
  return parts.length === 1 ? parts[0]! : { OR: parts };
}


export function phraseMatchSql(alias: string, phrase: PhraseForms, brandIds: bigint[]): Prisma.Sql {
  const a = Prisma.raw(alias);
  const rawPattern = `%${escapeLikePattern(phrase.raw)}%`;
  const parts: Prisma.Sql[] = [Prisma.sql`${a}.search_text LIKE ${rawPattern}`];
  if (phrase.compact && phrase.compact !== phrase.raw) {
    parts.push(Prisma.sql`${a}.search_text LIKE ${`%${escapeLikePattern(phrase.compact)}%`}`);
  }
  if (brandIds.length > 0) {
    parts.push(Prisma.sql`${a}."brand_id" IN (${Prisma.join(brandIds)})`);
  }
  return Prisma.sql`(${Prisma.join(parts, ' OR ')})`;
}
