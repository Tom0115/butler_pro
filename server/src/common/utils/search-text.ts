import { pinyin } from 'pinyin-pro';
import { foldFullwidth, stripInvisible } from '@butler/api-contracts';

/**
 * search_text 生成（REQUIREMENTS 5.4 搜索机制；2026-10-08 上提 common——商品档案与
 * 销售明细行两处消费，生成与查询分词必须同源同规范）：
 * 把 名称/编码/规格/品牌/各别名 及各自拼音全拼、拼音首字母拼成一个字段，
 * 统一小写、空格分隔。搜索时输入按空格分词逐词 LIKE，多词 AND 全命中。
 *
 * 规则：
 * - 汉字 → 拼音全拼 + 首字母两种形态都保留（"农心" → nongxin nx）
 * - 非汉字原样保留（字母转小写）；去掉标点符号（仅保留字母数字与 CJK）
 * - 输入/数据任一变化时由消费方重算，本文件全部为纯函数
 */

// 去符号：仅保留字母、数字与 CJK，其余替换为空格（保证词边界清晰）。
// 先剥不可见字符再替换——词中间的零宽若按符号替换成空格会把一个词拆成两个
// （"可\u200B乐" → "可 乐"），脏名字的商品用干净关键词搜不到；剥除保词完整
// 2026-10-31 再加一层全角转半角：全角字母数字属 Script=Common，不在白名单里，会被整段
// 丢成空格——编码/名称里带全角的行（从 Excel 粘进来的很常见）用任何关键词都搜不到；
// 折叠后 `ＡＢＣ` 就是 `abc`，与手输的查询同形。
// 口径（清洗三兄弟怎么分工、编码为何保符号）见 docs/conventions/text.md。
function normalize(raw: string): string {
  // 换行/制表先变空格再剥不可见（2026-11-01）：stripInvisible 是"删除"语义，直接吃
  // `可乐\nKELE` 会粘成 `可乐kele` 一条词；这里要的是词边界。服务层也可能被直接调用
  // （不经契约工厂），所以这一层自己兜住，不依赖上游洗过。
  return foldFullwidth(stripInvisible(raw.replace(/[\t\n\r\v\f]/g, ' ')))
    .replace(/[^\p{Script=Latin}\p{Script=Han}\p{Script=Greek}\p{Script=Cyrillic}\d]+/gu, ' ')
    .toLowerCase()
    .trim();
}

// 词条 → 三种检索形态（2026-11-01 搜索两阶段改造）：
//   raw     —— 保符号（`k-1型开关`），让"含符号的输入"能精确命中，不再被拆成 k / 1
//   compact —— 去符号连写（`k1型开关`），让 `k1` 能搜到 `K-1`
//   words   —— 现有分词 + 拼音（`k 1 型开关 xingkaiguan xk`），兜住写法差异
// 三者都进 search_text：LIKE 是子串匹配，谁命中都算；精度靠查询侧两阶段区分。
export type SearchForms = { raw: string; compact: string; words: string[] };

function toRawForm(value: string): string {
  return foldFullwidth(stripInvisible(value.replace(/[\t\n\r\v\f]/g, ' ')))
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function toCompactForm(raw: string): string {
  return raw.replace(/[^a-z0-9\u4e00-\u9fff]/g, '');
}

export function buildSearchForms(value: string, pinyinMode: 'full' | 'initials' = 'full'): SearchForms {
  if (!value) return { raw: '', compact: '', words: [] };
  const raw = toRawForm(value);
  const compact = toCompactForm(raw);
  const words = pinyinMode === 'initials' ? expandTermInitials(value) : expandTerm(value);
  return { raw, compact, words };
}

// 单个词条 → [原词(小写), 全拼, 首字母]，非汉字词条原词即可
function expandTerm(term: string): string[] {
  const results = new Set<string>();
  const clean = normalize(term);
  if (clean) results.add(clean);
  if (/[\p{Script=Han}]/u.test(term)) {
    const full = normalize(pinyin(term, { toneType: 'none', type: 'array', nonZh: 'consecutive' }).join(''));
    const abbr = normalize(pinyin(term, { pattern: 'first', toneType: 'none', type: 'array', nonZh: 'consecutive' }).join(''));
    if (full) results.add(full);
    if (abbr) results.add(abbr);
  }
  return [...results];
}

/** 单个词条 → [原词(小写), 首字母]（行级版：不含全拼——2026-10-08 定稿，全拼由商品
 *  档案路承接，行级省约三成索引与存储） */
function expandTermInitials(term: string): string[] {
  const results = new Set<string>();
  const clean = normalize(term);
  if (clean) results.add(clean);
  if (/[\p{Script=Han}]/u.test(term)) {
    const abbr = normalize(pinyin(term, { pattern: 'first', toneType: 'none', type: 'array', nonZh: 'consecutive' }).join(''));
    if (abbr) results.add(abbr);
  }
  return [...results];
}

// 多词条 → 去重后的 search_text（每个词条都带 raw / compact / words 三形态）
function collectForms(terms: Array<string | null | undefined>, pinyinMode: 'full' | 'initials'): string {
  const out = new Set<string>();
  for (const term of terms) {
    if (!term) continue;
    const forms = buildSearchForms(term, pinyinMode);
    if (forms.raw) out.add(forms.raw);
    if (forms.compact) out.add(forms.compact);
    for (const word of forms.words) out.add(word);
  }
  return [...out].join(' ');
}

export function buildSearchText(parts: {
  name: string;
  code: string;
  spec?: string | null;
  aliases?: string[]; // 已拆分的别名数组
}): string {
  return collectForms([parts.name, parts.code, parts.spec, ...(parts.aliases ?? [])], 'full');
}

/** 品牌检索令牌（方案 A）：名称 + 拼音全拼 + 首字母，规范与商品档案同源（expandTerm）。
 *  落库 search_token；搜索时先在品牌表按此列命中出 brand_id 集合，再回商品表用
 *  `search_text LIKE OR brand_id IN (...)` 单表收口（避免跨表 OR 废 trgm 索引）。 */
export function buildBrandSearchText(name: string): string {
  return collectForms([name], 'full');
}

/** 销售明细行级聚合搜索快照（2026-10-08 定稿）：行创建时点定格的"当时可检索形态"
 *  ——标准行 = 档案 名/码/规格/品牌/别名 + 单位，自定义行 = 手打名/规格/单位；
 *  每词 原词 + 拼音首字母（无全拼）。冻结派生：商品档案后续改名不加别名均不回填 */
export function buildItemSearchText(parts: {
  name: string;
  code?: string | null;
  spec?: string | null;
  brandName?: string | null;
  aliases?: string[];
  unit?: string | null;
}): string {
  return collectForms(
    [parts.name, parts.code, parts.spec, parts.brandName, ...(parts.aliases ?? []), parts.unit],
    'initials',
  );
}

// 档案别名列拆分（varchar 半角逗号分隔），销售行快照口径：连全角逗号一并拆成多词
// （契约只禁别名含半角逗号，全角是合法成分——多拆只多出检索词，无正确性影响）。
// 严格往返解析（只拆半角、与写入口径 join(',') 对齐）在 product-data.ts splitAliasColumn。
export function splitAliasText(raw: string | null | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(/[,，]/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

// 查询关键词分词：与 buildSearchText 同一套规范化，保证词形一致
export function splitKeywords(input: string): string[] {
  return normalize(input)
    .split(/\s+/)
    .filter((s) => s.length > 0);
}

// 查询串 → 按用户输入的"段"分组，每段带三形态（2026-11-01 两阶段搜索的输入侧）
// 段 = 用户用空白隔开的一段；段内不再拆开，`k-1` 是一个整体而不是 k 和 1
export type KeywordPhrase = { raw: string; compact: string; words: string[]; hasSymbol: boolean };

export function parseKeywordQuery(input: string): KeywordPhrase[] {
  const text = toRawForm(input);
  if (!text) return [];
  return text
    .split(' ')
    .filter((s) => s.length > 0)
    .map((raw) => ({
      raw,
      compact: toCompactForm(raw),
      words: normalize(raw).split(/\s+/).filter((s) => s.length > 0),
      hasSymbol: /[^a-z0-9\u4e00-\u9fff]/.test(raw),
    }));
}
