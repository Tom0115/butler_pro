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

// 2b 兜底切分：仅当词同时含汉字与字母/数字时按 汉字/字母/数字 三类边界切开（跨字段连打的零命中兜底）；纯拉丁与纯汉字词不切，编码精度不伤
export function splitMixedWord(word: string): string[] | null {
  if (!/[\p{Script=Han}]/u.test(word) || !/[a-z0-9]/.test(word)) return null;
  const parts: string[] = [];
  let current = '';
  let currentClass: 'han' | 'digit' | 'letter' | null = null;
  const classOf = (ch: string): 'han' | 'digit' | 'letter' => {
    if (/[\p{Script=Han}]/u.test(ch)) return 'han';
    if (/[0-9]/.test(ch)) return 'digit';
    return 'letter';
  };
  for (const ch of word) {
    const cls = classOf(ch);
    if (cls !== currentClass) {
      if (current) parts.push(current);
      current = ch;
      currentClass = cls;
    } else {
      current += ch;
    }
  }
  if (current) parts.push(current);
  const kept = parts.filter((p) => (classOf(p[0]) === 'han' ? [...p].length >= 2 : true));
  return kept.length >= 2 ? kept : null;
}
