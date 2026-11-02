import { Prisma } from '../../generated/prisma-client/client.js';
import { escapeLikePattern } from './like-escape.js';
import { parseKeywordQuery, splitKeywords } from './search-text.js';

// 品牌关键词两段式（方案 A）：先在小表把词解析成 brand_id，再回商品表单表 (LIKE OR brand_id IN)；跨表 OR 会废 BitmapOr 退化成全表扫（实测 8ms vs 142ms）

// 只依赖品牌表的读句柄（PrismaService / 事务客户端均可传入）
export type BrandKeywordDb = Pick<Prisma.TransactionClient, 'brand'>;

// 一段用户输入在精确阶段的两种形态（见 search-text.ts parseKeywordQuery）
export type PhraseForms = { raw: string; compact: string };

// 匹配单元：精确阶段 = 用户输入的一段（raw/compact），回退阶段 = 分词后的一个词；全仓共用这一份切分
export type KeywordUnit = PhraseForms;

export type KeywordPlan = { precise: KeywordUnit[]; fallback: KeywordUnit[] };

// 关键词 → 两阶段计划：先按“段”精确匹配，零命中才退回分词宽松匹配（保召回）
export function planKeyword(input: string): KeywordPlan {
  return {
    precise: parseKeywordQuery(input),
    fallback: splitKeywords(input).map((w) => ({ raw: w, compact: '' })),
  };
}

// 一个单元实际要试的 LIKE needle：有 compact 且与 raw 不同时两者都试。
export function unitNeedles(unit: KeywordUnit): string[] {
  return unit.compact && unit.compact !== unit.raw ? [unit.raw, unit.compact] : [unit.raw];
}

// 第 1 段：把查询词解析成命中的品牌 id（品牌表小，contains 顺序扫即可；search_token 已小写，无需 insensitive）
export async function resolveBrandIds(db: BrandKeywordDb, word: string): Promise<bigint[]> {
  const rows = await db.brand.findMany({
    where: { searchToken: { contains: escapeLikePattern(word) } },
    select: { id: true },
  });
  return rows.map((r) => r.id);
}

// 第 1 段批量版：单条 OR 查询取回命中任一词的品牌行，内存按词切分（省 N 次往返）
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

// 精确阶段的 Prisma where 版（降级 some 路径）：search_text 命中 raw/compact 或品牌命中，与 phraseMatchSql 同语义
export function productBrandPhraseMatch(unit: KeywordUnit, brandIds: bigint[]): Prisma.ProductWhereInput {
  const parts: Prisma.ProductWhereInput[] = unitNeedles(unit).map((n) => ({ searchText: { contains: n } }));
  if (brandIds.length > 0) parts.push({ brandId: { in: brandIds } });
  return parts.length === 1 ? parts[0]! : { OR: parts };
}

// 商品表关键词条件（三处列表共用）：按“单元”匹配，k-1 只查 %k-1%/%k1% 而不被拆成 k 和 1；brandIds 空则退化为纯 LIKE，不产出 IN ()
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
