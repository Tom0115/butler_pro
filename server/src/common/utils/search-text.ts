import { pinyin } from 'pinyin-pro';
import { foldFullwidth, stripInvisible } from '@butler/api-contracts';

function normalize(raw: string): string {

  return foldFullwidth(stripInvisible(raw.replace(/[\t\n\r\v\f]/g, ' ')))
    .replace(/[^\p{Script=Latin}\p{Script=Han}\p{Script=Greek}\p{Script=Cyrillic}\d]+/gu, ' ')
    .toLowerCase()
    .trim();
}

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

export function compactKey(value: string): string {
  return toCompactForm(toRawForm(value));
}

export function buildSearchForms(value: string, pinyinMode: 'full' | 'initials' = 'full'): SearchForms {
  if (!value) return { raw: '', compact: '', words: [] };
  const raw = toRawForm(value);
  const compact = toCompactForm(raw);
  const words = pinyinMode === 'initials' ? expandTermInitials(value) : expandTerm(value);
  return { raw, compact, words };
}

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
  aliases?: string[];
}): string {
  return collectForms([parts.name, parts.code, parts.spec, ...(parts.aliases ?? [])], 'full');
}

export function buildBrandSearchText(name: string): string {
  return collectForms([name], 'full');
}

export function buildCustomerSearchText(parts: { name: string; contact?: string | null }): string {
  return collectForms([parts.name, parts.contact], 'full');
}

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

export function splitAliasText(raw: string | null | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(/[,，]/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

export function splitKeywords(input: string): string[] {
  return normalize(input)
    .split(/\s+/)
    .filter((s) => s.length > 0);
}

export type KeywordPhrase = { raw: string; compact: string };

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

export function planKeyword(input: string): KeywordPlan {
  return {
    precise: parseKeywordQuery(input),
    fallback: splitKeywords(input).map((w) => ({ raw: w, compact: '' })),
  };
}

export function unitNeedles(unit: KeywordUnit): string[] {
  return unit.compact && unit.compact !== unit.raw ? [unit.raw, unit.compact] : [unit.raw];
}
