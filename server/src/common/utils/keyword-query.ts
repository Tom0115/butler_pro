import { normalize, toCompactForm, toRawForm } from './search-forms.js';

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

// 一个关键词的 LIKE 匹配形态：compact 有意义（非空且异于 raw）时 raw + compact 双 needle，否则只 raw
export function unitNeedles(unit: KeywordUnit): string[] {
  return unit.compact && unit.compact !== unit.raw ? [unit.raw, unit.compact] : [unit.raw];
}
