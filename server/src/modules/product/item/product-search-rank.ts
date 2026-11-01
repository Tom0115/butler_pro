import { Prisma } from '../../../generated/prisma-client/client.js';
import { escapeLikePattern } from '../../../common/utils/like-escape.js';

/**
 * 关键词搜索的词级相关性排序（REQUIREMENTS 5.4，2026-09-24 定稿）：
 * ① 名称精确 = 查询串 → ② 名称前缀 → ③ 首词在 名称+规格 的位置（越靠前越相关）
 * → ④ 各词命中总次数（降序）→ ⑤ 名称升序、id 升序（稳定兜底）。
 *
 * 设计依据：多词碎片搜索的区分信息常在规格（如 NXB-63 2P C40），名称级两档
 * （精确/前缀）对多词场景全体落空，排序退化为名称字典序——规格里"词命中在哪、
 * 命中几次"未被消费。词级两档补上：首词@0（如"2P C63"以 2 开头）优先于命中
 * 靠后的（NXB-63 2P …），多命中（NXB-63 2P C63 的 63×2）优先于少命中（C40）。
 *
 * 口径边界：
 * - position() 未命中返回 0 而非 -1，经 NULLIF→COALESCE 兜 +∞（拼音/编码词在
 *   名称+规格中无文本可命中，恒 +∞；WHERE 已保证该词在 search_text 命中，
 *   此处只是无位置信号，全体平级后落名称序——与旧口径行为一致）
 * - 次数 = (len(文本) - len(替换后)) / 词长，按词长归一后求和；词重叠（如 6 与 63）
 *   双计——反映命中密度，接受；拼音/编码词在名称+规格中无文本可命中，位置与次数
 *   恒平级（见上一条），排序落名称序——与旧口径行为一致
 * - 空词（纯符号输入分词为空）：位置恒 +∞、次数恒 0，排序退化为旧三级
 * - 性能：每行 1+2×词数 个标量表达式，千级全表扫描毫秒级（与 WHERE 的 LIKE
 *   同量级）；数万级数据时与 5.4 的 trgm 索引决策一并重审，本函数整体替换
 *
 * 安全：查询串/词只经 Prisma 参数位传入（词形已 normalize 无通配符）；
 * 词长与哨兵常量为内部数值，以 raw 字面量内联（非用户输入，零注入面），
 * 并避开除法/COALESCE 的参数类型推断歧义。
 */

// 未命中的位置哨兵：int4 上限，排序语义上的 +∞
const UNMATCHED_POSITION = 2147483647;

// **裸整数字面量不能进 ORDER BY**：PG 把 `ORDER BY 2147483647` 当"第 2147483647 列"
// （ordinal 解析），报 42P10 `ORDER BY position 2147483647 is not in select list`。
// 纯符号关键词（`！`、`!!!`）分词为空时 position 与命中次数都退化成常量，正好踩中
// ——2026-11-01 现场 500 即此。常量一律 CAST 成表达式再拼。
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
