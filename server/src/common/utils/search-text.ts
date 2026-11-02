import { pinyin } from 'pinyin-pro';
import { foldFullwidth, stripInvisible } from '@butler/api-contracts';

// search_text 生成（5.4 搜索机制）：名称/编码/规格/品牌/别名 + 拼音全拼与首字母拼成一段小写文本，生成与查询分词必须同源

// 去符号：先剥不可见字符再替换（词中间零宽变空格会把词拆开，脏名字搜不到），全角字母数字先转半角（否则整段丢成空格）
function normalize(raw: string): string {
    // 换行/制表先变空格再剥不可见（stripInvisible 是删除语义，直接吃会把多行文本粘成一个词）
  return foldFullwidth(stripInvisible(raw.replace(/[\t\n\r\v\f]/g, ' ')))
    .replace(/[^\p{Script=Latin}\p{Script=Han}\p{Script=Greek}\p{Script=Cyrillic}\d]+/gu, ' ')
    .toLowerCase()
    .trim();
}

// 词条三种检索形态：raw 保符号（k-1型）、compact 去符号连写（k1型）、words 分词+拼音；三者都进 search_text，精度靠查询侧两阶段区分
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

// 单个词条 → [原词小写, 首字母]（行级版不含全拼——全拼由商品档案承接，行级省约三成索引与存储）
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

// 品牌检索令牌：名称 + 拼音全拼 + 首字母，落 search_token；搜索时先在品牌表命中 brand_id，再回商品表单表收口（避免跨表 OR 废 trgm）
export function buildBrandSearchText(name: string): string {
  return collectForms([name], 'full');
}

// 销售行级搜索快照：行创建时点定格的检索形态（标准行取档案字段、自定义行取手打），每词只留原词+首字母；档案后续改名不回填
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

// 别名列拆分（半角逗号分隔，连全角逗号一并拆——契约只禁半角，多拆只多检索词）；严格往返解析在 product-data.ts splitAliasColumn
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

// 查询串 → 按用户输入的“段”分组，每段带 raw/compact 两形态；段内不再拆，k-1 是一个整体
export type KeywordPhrase = { raw: string; compact: string };

export function parseKeywordQuery(input: string): KeywordPhrase[] {
  const text = toRawForm(input);
  if (!text) return [];
  return text
    .split(' ')
    .filter((s) => s.length > 0)
    .map((raw) => ({ raw, compact: toCompactForm(raw) }));
}
