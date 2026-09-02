import { pinyin } from 'pinyin-pro';

/**
 * search_text 生成（REQUIREMENTS 5.4 搜索机制）：
 * 把 名称/编码/规格/品牌/各别名 及各自拼音全拼、拼音首字母拼成一个字段，
 * 统一小写、空格分隔。搜索时输入按空格分词逐词 LIKE，多词 AND 全命中。
 *
 * 规则：
 * - 汉字 → 拼音全拼 + 首字母两种形态都保留（"农心" → nongxin nx）
 * - 非汉字原样保留（字母转小写）；去掉标点符号（仅保留字母数字与 CJK）
 * - 输入/数据任一变化时由商品服务重算，本函数是纯函数
 */

/** 去符号：仅保留字母、数字与 CJK，其余替换为空格（保证词边界清晰） */
function normalize(raw: string): string {
  return raw
    .replace(/[^\p{Script=Latin}\p{Script=Han}\p{Script=Greek}\p{Script=Cyrillic}\d]+/gu, ' ')
    .toLowerCase()
    .trim();
}

/** 单个词条 → [原词(小写), 全拼, 首字母]，非汉字词条原词即可 */
function expandTerm(term: string): string[] {
  const results = new Set<string>();
  const clean = normalize(term);
  if (clean) results.add(clean);
  // 含汉字才需要拼音形态
  if (/[\p{Script=Han}]/u.test(term)) {
    const full = normalize(pinyin(term, { toneType: 'none', type: 'array', nonZh: 'consecutive' }).join(''));
    const abbr = normalize(pinyin(term, { pattern: 'first', toneType: 'none', type: 'array', nonZh: 'consecutive' }).join(''));
    if (full) results.add(full);
    if (abbr) results.add(abbr);
  }
  return [...results];
}

export function buildSearchText(parts: {
  name: string;
  code: string;
  spec?: string | null;
  brandName?: string | null;
  aliases?: string[]; // 已拆分的别名数组
}): string {
  const terms: string[] = [parts.name, parts.code];
  if (parts.spec) terms.push(parts.spec);
  if (parts.brandName) terms.push(parts.brandName);
  if (parts.aliases?.length) terms.push(...parts.aliases);

  const expanded = new Set<string>();
  for (const term of terms) {
    if (!term) continue;
    for (const t of expandTerm(term)) expanded.add(t);
  }
  return [...expanded].join(' ');
}

/** 查询关键词分词：与 buildSearchText 同一套规范化，保证词形一致 */
export function splitKeywords(input: string): string[] {
  return normalize(input)
    .split(/\s+/)
    .filter((s) => s.length > 0);
}
