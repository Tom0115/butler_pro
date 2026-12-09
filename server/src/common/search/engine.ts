import { Prisma } from '../../generated/prisma-client/client.js';
import { normalizeForDup } from '@butler/api-contracts';
import {
  containsPattern,
  escapeLikePattern,
  prefixPattern,
} from '../utils/like-escape.js';
import { toCompactForm } from './forms.js';
import {
  parseKeywordQuery,
  splitKeywords,
  splitMixedWord,
  unitNeedles,
  type KeywordPhrase,
} from './keyword-query.js';

export type BrandKeywordDb = Pick<Prisma.TransactionClient, 'brand'>;

// 品牌词解析：needle 逐个在 brands.search_text 子串匹配后分桶——brand_id 面把品牌词命中转成行过滤
export async function resolveKeywordBrandIds(
  db: BrandKeywordDb,
  words: readonly string[],
): Promise<Map<string, bigint[]>> {
  const unique = [...new Set(words)];
  const result = new Map<string, bigint[]>(unique.map((w) => [w, []]));
  if (unique.length === 0) return result;
  const rows = await db.brand.findMany({
    where: { OR: unique.map((w) => ({ searchText: { contains: escapeLikePattern(w), mode: 'insensitive' } })) },
    select: { id: true, searchText: true },
  });
  for (const w of unique) {
    const bucket = result.get(w)!;
    const needle = w.toLowerCase();
    for (const r of rows) {
      if (r.searchText.includes(needle)) bucket.push(r.id);
    }
  }
  return result;
}

// 单词元的 SQL 匹配支：raw 必配，compact 异形时加一支，品牌 id 桶非空时加 brand_id 支
export function phraseMatchSql(alias: string, phrase: KeywordPhrase, brandIds: bigint[]): Prisma.Sql {
  const a = Prisma.raw(alias);
  const rawPattern = containsPattern(phrase.raw);
  const parts: Prisma.Sql[] = [Prisma.sql`${a}.search_text LIKE ${rawPattern}`];
  if (phrase.compact && phrase.compact !== phrase.raw) {
    parts.push(Prisma.sql`${a}.search_text LIKE ${containsPattern(phrase.compact)}`);
  }
  if (brandIds.length > 0) {
    parts.push(Prisma.sql`${a}."brand_id" IN (${Prisma.join(brandIds)})`);
  }
  return Prisma.sql`(${Prisma.join(parts, ' OR ')})`;
}

const UNMATCHED_POSITION = 2147483647;

const UNMATCHED_POSITION_SQL = Prisma.raw(`CAST(${UNMATCHED_POSITION} AS int)`);
const ZERO_SQL = Prisma.raw('CAST(0 AS int)');

// 相关度排序：命中形态档（编码等值/前缀 + name_norm/spec_norm 档）+ 词位置 + 词频 + 稳定尾序；specSurface:false 退化 name 维度
export function relevanceOrderSql(
  q: string,
  words: string[],
  exact?: { phrase: string; compact: string; codePrefixPattern: string },
  opts?: { specSurface?: boolean },
): Prisma.Sql {
  const specSurface = opts?.specSurface ?? true;
  const nameNorm = normalizeForDup(q);
  const nameNormPrefix = prefixPattern(nameNorm);
  const specNorm = specSurface ? toCompactForm(q) : '';
  const specNormPrefix = prefixPattern(specNorm);
  const specExact = specNorm ? Prisma.sql`WHEN spec_norm = ${specNorm} THEN 0` : Prisma.empty;
  const specPrefix = specNorm ? Prisma.sql`WHEN spec_norm LIKE ${specNormPrefix} THEN 1` : Prisma.empty;

  const txt = specSurface
    ? Prisma.sql`lower(name || ' ' || coalesce(spec, ''))`
    : Prisma.sql`lower(name)`;
  const first = words[0];
  const position = first
    ? Prisma.sql`COALESCE(NULLIF(position(${first} in ${txt}), 0), ${UNMATCHED_POSITION_SQL})`
    : Prisma.sql`${UNMATCHED_POSITION_SQL}`;
  const hits = words.length
    ? Prisma.sql`(${Prisma.join(
        words.map(
          (w) =>
            Prisma.sql`(length(${txt}) - length(replace(${txt}, ${w}, ''))) / ${Prisma.raw(
              String([...w].length),
            )}`,
        ),
        ' + ',
      )})`
    : Prisma.sql`${ZERO_SQL}`;

  let tier: Prisma.Sql | null = null;
  if (exact) {
    let t: Prisma.Sql = Prisma.raw('CAST(4 AS int)');
    if (exact.compact) {
      t = Prisma.sql`CASE WHEN search_text LIKE ${containsPattern(exact.compact)} THEN 3 ELSE ${t} END`;
    }
    if (exact.phrase) {
      t = Prisma.sql`CASE WHEN search_text LIKE ${containsPattern(exact.phrase)} THEN 2 ELSE ${t} END`;
    }
    t = Prisma.sql`CASE WHEN lower(code) LIKE ${exact.codePrefixPattern} THEN 1 ELSE ${t} END`;
    t = Prisma.sql`CASE WHEN lower(code) = ${exact.phrase} THEN 0 ELSE ${t} END`;
    tier = t;
  }
  const head = tier ? Prisma.sql`${tier}, ` : Prisma.empty;
  return Prisma.sql`
    ${head}CASE WHEN name_norm = ${nameNorm} THEN 0 ${specExact}
         WHEN name_norm LIKE ${nameNormPrefix} ESCAPE '\\' THEN 1
         ${specPrefix} ELSE 2 END,
    ${position},
    ${hits} DESC,
    name ASC, id ASC
  `;
}

export interface ProductSearchPlan {
  q: string;
  words: string[];
  phrases: KeywordPhrase[];
  rankExtra: { phrase: string; compact: string; codePrefixPattern: string };
  looseWords: string[] | null;
}

export type ProductSearchPhase = 'precise' | 'fallback' | 'fallback-split';

export function buildProductSearchPlan(keyword: string): ProductSearchPlan {
  const q = keyword.trim();
  const words = splitKeywords(keyword);
  const phrases = parseKeywordQuery(q);
  const first = phrases[0];
  const looseWords = words.some((w) => splitMixedWord(w) !== null)
    ? [...new Set(words.flatMap((w) => splitMixedWord(w) ?? [w]))]
    : null;
  return {
    q,
    words,
    phrases,
    rankExtra: {
      phrase: first?.raw ?? '',
      compact: first?.compact ?? '',
      codePrefixPattern: prefixPattern(first?.raw ?? ''),
    },
    looseWords,
  };
}

export async function buildProductSearchWhere(
  db: Pick<Prisma.TransactionClient, 'brand'>,
  plan: ProductSearchPlan,
  phase: ProductSearchPhase,
  baseConditions: Prisma.Sql[],
  alias = 'products',
  opts?: { brandSurface?: boolean },
): Promise<Prisma.Sql> {
  const brandSurface = opts?.brandSurface ?? true;
  const conditions = [...baseConditions];
  if (phase === 'precise') {
    const needles = [...new Set(plan.phrases.flatMap((p) => [p.raw, p.compact]).filter(Boolean))];
    const brandIdsByNeedle = brandSurface
      ? await resolveKeywordBrandIds(db, needles)
      : new Map<string, bigint[]>();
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
    const words = phase === 'fallback-split' ? (plan.looseWords ?? plan.words) : plan.words;
    const brandIdsByWord = brandSurface
      ? await resolveKeywordBrandIds(db, words)
      : new Map<string, bigint[]>();
    for (const word of words) {
      conditions.push(phraseMatchSql(alias, { raw: word, compact: '' }, brandIdsByWord.get(word) ?? []));
    }
  }
  return conditions.length > 0 ? Prisma.join(conditions, ' AND ') : Prisma.sql`TRUE`;
}

// 排序：2b 阶段的词级信号用切分后的 parts，其余阶段用原词
export function buildProductSearchOrder(plan: ProductSearchPlan, phase: ProductSearchPhase = 'fallback'): Prisma.Sql {
  return relevanceOrderSql(plan.q, phase === 'fallback-split' ? (plan.looseWords ?? plan.words) : plan.words, plan.rankExtra);
}

export type ProductSearchPhaseOutcome = { phase: ProductSearchPhase; total: number };

export function nextProductSearchPhase(
  plan: ProductSearchPlan,
  executed: readonly ProductSearchPhaseOutcome[],
): ProductSearchPhase | null {
  const totals = new Map<ProductSearchPhase, number>(executed.map((e) => [e.phase, e.total]));
  const precise = totals.get('precise');
  const fallback = totals.get('fallback');
  if (plan.phrases.length > 0 && precise === undefined) return 'precise';
  if (precise !== undefined && (precise > 0 || plan.words.length === 0)) return null;
  if (fallback === undefined) return 'fallback';
  if (fallback > 0 || plan.looseWords == null) return null;
  if (!totals.has('fallback-split')) return 'fallback-split';
  return null;
}

export function nextProductSuggestPhase(
  plan: ProductSearchPlan,
  executed: readonly ProductSearchPhaseOutcome[],
): ProductSearchPhase | null {
  const totals = new Map<ProductSearchPhase, number>(executed.map((e) => [e.phase, e.total]));
  const precise = totals.get('precise');
  if (precise === undefined) return 'precise';
  if (precise > 0 || plan.phrases.length === 0 || plan.words.length === 0) return null;
  const fallback = totals.get('fallback');
  if (fallback === undefined) return 'fallback';
  if (fallback > 0 || plan.looseWords == null) return null;
  if (!totals.has('fallback-split')) return 'fallback-split';
  return null;
}

// 命中行定位的词集：精确词元双形态 ∪ 回退分词 ∪ 2b 切分词去重——与列表命中语义对齐（单据经切分词命中时，含任一切分词的行即命中行）
export function detailMatchNeedles(keyword: string): string[] {
  if (!keyword.trim()) return [];
  const plan = buildProductSearchPlan(keyword);
  return [
    ...new Set([
      ...plan.phrases.flatMap(unitNeedles),
      ...plan.words,
      ...(plan.looseWords ?? []),
    ]),
  ];
}

// 三段检索梯子：按相位机顺序执行，首个 total>0 的结果即返回；梯子走完返回最后一段结果（可能为 0）
export async function runSaleSearchLadder<T extends { total: number }>(
  plan: ProductSearchPlan,
  run: (phase: ProductSearchPhase) => Promise<T>,
): Promise<T | undefined> {
  const executed: ProductSearchPhaseOutcome[] = [];
  let last: T | undefined;
  for (;;) {
    const phase = nextProductSearchPhase(plan, executed);
    if (!phase) return last;
    last = await run(phase);
    if (last.total > 0) return last;
    executed.push({ phase, total: last.total });
  }
}
