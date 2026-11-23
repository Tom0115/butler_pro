import { pinyin } from 'pinyin-pro';
import { foldFullwidth, stripInvisible } from '@butler/api-contracts';

// 关键词归一（严格档）：弃符号与非白名单文字（拉丁/汉字/希腊/西里尔/数字外全弃），供词袋与拼音展开用
function normalize(raw: string): string {

  return foldFullwidth(stripInvisible(raw.replace(/[\t\n\r\v\f]/g, ' ')))
    .replace(/[^\p{Script=Latin}\p{Script=Han}\p{Script=Greek}\p{Script=Cyrillic}\d]+/gu, ' ')
    .toLowerCase()
    .trim();
}

export type SearchForms = { raw: string; compact: string; words: string[] };

// 宽松归一（raw 档）：保符号、空白压缩、小写——精确阶段 LIKE 匹配的形态
function toRawForm(value: string): string {
  return foldFullwidth(stripInvisible(value.replace(/[\t\n\r\v\f]/g, ' ')))
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

// 紧排形态（compact 档）：去符号只留小写字母数字汉字——加速档匹配用
function toCompactForm(raw: string): string {
  return raw.replace(/[^a-z0-9\u4e00-\u9fff]/g, '');
}

// 紧排判重键：value → compact 形态（外部对 value 做紧排比较的入口）
export function compactKey(value: string): string {
  return toCompactForm(toRawForm(value));
}

// 一个词的检索三形态（raw/compact/words）；initials 模式只展开拼音首字母（行项目省体积）
export function buildSearchForms(value: string, pinyinMode: 'full' | 'initials' = 'full'): SearchForms {
  if (!value) return { raw: '', compact: '', words: [] };
  const raw = toRawForm(value);
  const compact = toCompactForm(raw);
  const words = pinyinMode === 'initials' ? expandTermInitials(value) : expandTerm(value);
  return { raw, compact, words };
}

// 全量形态展开：归一词 + 全拼 + 拼音首字母（仅含汉字才做拼音）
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

// 首字母模式展开：归一词 + 拼音首字母（省体积档，不做全拼）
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

// 多词汇成词袋：逐词取三形态、去重、空格连接——search_text 的最终形态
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

// 商品 search_text：名称 + 编码 + 规格 + 别名（全量拼音）
export function buildSearchText(parts: {
  name: string;
  code: string;
  spec?: string | null;
  aliases?: string[];
}): string {
  return collectForms([parts.name, parts.code, parts.spec, ...(parts.aliases ?? [])], 'full');
}

// 品牌 search_text：仅名称
export function buildBrandSearchText(name: string): string {
  return collectForms([name], 'full');
}

// 客户 search_text：名称 + 联系人 + 电话
export function buildCustomerSearchText(parts: {
  name: string;
  contact?: string | null;
  phone?: string | null;
}): string {
  return collectForms([parts.name, parts.contact, parts.phone], 'full');
}

// 行项目 search_text：名称/编码/规格/品牌名/别名/单位（首字母模式，省体积）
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

// 别名拆分：按半角/全角逗号切、去空白项
export function splitAliasText(raw: string | null | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(/[,，]/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

// fallback 档切词：归一（弃符号）后按空白切——precise 档未命中时的降级关键词
export function splitKeywords(input: string): string[] {
  return normalize(input)
    .split(/\s+/)
    .filter((s) => s.length > 0);
}

export type KeywordPhrase = { raw: string; compact: string };

// precise 档切词：保符号 raw + 每词 compact——精确阶段的双形态关键词
export function parseKeywordQuery(input: string): KeywordPhrase[] {
  const text = toRawForm(input);
  if (!text) return [];
  return text
    .split(' ')
    .filter((s) => s.length > 0)
    .map((raw) => ({ raw, compact: toCompactForm(raw) }));
}

export type KeywordUnit = KeywordPhrase;

export type KeywordPlan = { precise: KeywordUnit[]; fallback: KeywordUnit[] };

// 两阶段检索计划：precise（保符号双形态）+ fallback（弃符号降级词）
export function planKeyword(input: string): KeywordPlan {
  return {
    precise: parseKeywordQuery(input),
    fallback: splitKeywords(input).map((w) => ({ raw: w, compact: '' })),
  };
}

// 一个关键词的 LIKE 匹配形态：compact 有意义（非空且异于 raw）时 raw + compact 双 needle，否则只 raw
export function unitNeedles(unit: KeywordUnit): string[] {
  return unit.compact && unit.compact !== unit.raw ? [unit.raw, unit.compact] : [unit.raw];
}
