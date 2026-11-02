import { Prisma } from '../../../generated/prisma-client/client.js';
import { escapeLikePattern } from '../../../common/utils/like-escape.js';

// 关键词相关性排序（5.4）：① 名称等于查询串 → ② 名称前缀 → ③ 首词在名称+规格中的位置（越靠前越相关）→ ④ 各词命中次数降序 → ⑤ 名称、id 升序兜底；词级两档是为多词碎片搜索（区分信息常在规格）补信号，position 未命中经 NULLIF→COALESCE 兜 +∞，空词退化回旧三级。查询串只进 Prisma 参数位，词长与哨兵为内部常量内联（零注入面）。

// 未命中的位置哨兵：int4 上限，排序语义上的 +∞
const UNMATCHED_POSITION = 2147483647;

// 裸整数字面量不能进 ORDER BY（PG 当列序号，报 42P10：纯符号关键词分词为空时 position 退化成常量，2026-11-01 现场 500 即此），常量一律 CAST 成表达式再拼。
const UNMATCHED_POSITION_SQL = Prisma.raw(`CAST(${UNMATCHED_POSITION} AS int)`);
const ZERO_SQL = Prisma.raw('CAST(0 AS int)');

export function relevanceOrderSql(
  q: string,
  likePattern: string,
  words: string[],
  exact?: { phrase: string; compact: string; codePrefixPattern: string },
): Prisma.Sql {
  // 相关性主体 = 名称+空格+规格：名称与规格是店主视角的商品主体文本，
  // 品牌/别名/拼音是补充信号——只进 WHERE 不进排序，避免长尾字段稀释位置信号
  const txt = Prisma.sql`lower(name || ' ' || coalesce(spec, ''))`;
  const first = words[0];
  const position = first
    ? Prisma.sql`COALESCE(NULLIF(position(${first} in ${txt}), 0), ${UNMATCHED_POSITION_SQL})`
    : Prisma.sql`${UNMATCHED_POSITION_SQL}`;
  const hits = words.length
    ? Prisma.sql`(${Prisma.join(
        words.map(
          (w) =>
            Prisma.sql`(length(${txt}) - length(replace(${txt}, ${w}, ''))) / ${Prisma.raw(
              String(w.length),
            )}`,
        ),
        ' + ',
      )})`
    : Prisma.sql`${ZERO_SQL}`;
  // 命中形态分档（2026-11-01 两阶段搜索）：精确阶段的几条压在分词命中之前——
  // 0 编码完全相等（扫码枪那一下）/ 1 编码前缀 / 2 原样命中（含符号）/ 3 连写命中 / 4 其余。
  // 调用方不传 exact（库存/销售/退货/客户不排编码档）时整段不拼：常量一旦进 ORDER BY
  // 就被 PG 当 ordinal（`ORDER BY 4` → 42P10，与 UNMATCHED_POSITION 同一类坑）。
  let tier: Prisma.Sql | null = null;
  if (exact) {
    let t: Prisma.Sql = Prisma.raw('CAST(4 AS int)');
    if (exact.compact) {
      t = Prisma.sql`CASE WHEN search_text LIKE ${`%${escapeLikePattern(exact.compact)}%`} THEN 3 ELSE ${t} END`;
    }
    if (exact.phrase) {
      t = Prisma.sql`CASE WHEN search_text LIKE ${`%${escapeLikePattern(exact.phrase)}%`} THEN 2 ELSE ${t} END`;
    }
    t = Prisma.sql`CASE WHEN lower(code) LIKE ${exact.codePrefixPattern} THEN 1 ELSE ${t} END`;
    t = Prisma.sql`CASE WHEN lower(code) = ${exact.phrase} THEN 0 ELSE ${t} END`;
    tier = t;
  }
  const head = tier ? Prisma.sql`${tier}, ` : Prisma.empty;
  return Prisma.sql`
    ${head}CASE WHEN name = ${q} THEN 0
         WHEN name LIKE ${likePattern} ESCAPE '\\' THEN 1
         ELSE 2 END,
    ${position},
    ${hits} DESC,
    name ASC, id ASC
  `;
}
