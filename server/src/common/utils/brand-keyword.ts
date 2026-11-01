import { Prisma } from '../../generated/prisma-client/client.js';
import { escapeLikePattern } from './like-escape.js';

/**
 * 品牌关键词两段式检索（方案 A，2026-10-28）：
 * 品牌名从 products.search_text 拆出到 search_token 后，商品侧搜索不再逐行拼品牌名，
 * 而是先把每个查询词在品牌表解析成命中的 brand_id 集合，再到商品表单表收口：
 *   (products.search_text LIKE '%词%' OR products.brand_id IN (命中的品牌 id))
 *
 * 为什么要两段式（而不是跨表 JOIN + OR）：PostgreSQL 的 BitmapOr 只在同一张表上合并索引，
 * 跨表的 `products.search_text LIKE ... OR brands.name LIKE ...` 会退化成全表扫描（本仓实测
 * 单字段 LIKE 8ms vs 跨表 OR ~142ms）。两段式里品牌解析走小表（顺序扫足够），商品侧保持
 * `search_text LIKE`（吃 products_search_text_trgm_idx）+ `brand_id IN`（吃 products_brand_id_idx）
 * 的同表 BitmapOr，命中集合与旧「search_text 内含品牌名」完全一致。
 */

// 只依赖品牌表的读句柄（PrismaService / 事务客户端均可传入）
export type BrandKeywordDb = Pick<Prisma.TransactionClient, 'brand'>;

// 一段用户输入在精确阶段的两种形态（见 search-text.ts parseKeywordQuery）
export type PhraseForms = { raw: string; compact: string };

/** 第 1 段：把一个查询词解析成命中的品牌 id 集合。
 *  品牌表量级小，用 Prisma contains（LIKE '%词%'）顺序扫即可，不建 trgm 索引；
 *  search_token 已统一小写（buildBrandSearchText 产出），词经 splitKeywords 也已小写，
 *  故不需要 mode: insensitive。contains 的 % / _ / \ 由 escapeLikePattern 转义。 */
export async function resolveBrandIds(db: BrandKeywordDb, word: string): Promise<bigint[]> {
  const rows = await db.brand.findMany({
    where: { searchToken: { contains: escapeLikePattern(word) } },
    select: { id: true },
  });
  return rows.map((r) => r.id);
}

// 第 1 段批量版：一次查询把多个词解析成 word→brandIds 映射，供读侧 whereSql 构造。
// 用单条 OR 查询取回「命中任一词」的品牌行，再在内存按词切分（品牌表量级小，省去 N 次往返）。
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

/** 第 2 段：单个查询词在商品表上的条件片段。
 *  alias 为商品表在查询中的别名（`products` 或 `p`）；brandIds 为空时退化为纯 LIKE，
 *  避免生成 `IN ()` 空列表语法错误。 */
export function keywordWordSql(
  alias: string,
  word: string,
  brandIds: bigint[],
): Prisma.Sql {
  const like = `%${word}%`;
  const a = Prisma.raw(alias);
  if (brandIds.length === 0) {
    return Prisma.sql`${a}.search_text LIKE ${like}`;
  }
  return Prisma.sql`(${a}.search_text LIKE ${like} OR ${a}."brand_id" IN (${Prisma.join(brandIds)}))`;
}

/** 商品表维度的「词命中」过滤（Prisma where 对象版，供降级 some 路径复用，
 *  与 keywordWordSql 的 raw SQL 语义保持一致）：search_text LIKE 或 brand_id ∈ 命中品牌。
 *  收口此处，避免销售/退货两处降级路径各写一份 productMatch 逻辑漂移。 */
export function productBrandWordMatch(word: string, brandIds: bigint[]): Prisma.ProductWhereInput {
  return brandIds.length > 0
    ? { OR: [{ searchText: { contains: word } }, { brandId: { in: brandIds } }] }
    : { searchText: { contains: word } };
}

/** 精确阶段：一段输入（保符号 + 连写两种形态）在商品表上的条件（2026-11-01 两阶段搜索）。
 *  与 keywordWordSql 的区别是**不经过分词**——`k-1` 查 `%k-1%`/`%k1%`，不会被拆成 k 和 1
 *  去命中所有含这两个字符的商品。品牌同样按这两种形态在 search_token 上命中。 */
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
