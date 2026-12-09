import { HAS_HAN_RE } from '@butler/api-contracts';
import { toCompactForm, toRawForm, toWordForm } from './forms.js';

// fallback 档切词：归一（弃符号）后按空白切——precise 档未命中时的降级关键词
export function splitKeywords(input: string): string[] {
  return toWordForm(input)
    .split(/\s+/)
    .filter((s) => s.length > 0);
}

export type KeywordUnit = { raw: string; compact: string };

// precise 档切词：保符号 raw + 每词 compact——精确阶段的双形态关键词
export function parseKeywordQuery(input: string): KeywordUnit[] {
  const text = toRawForm(input);
  if (!text) return [];
  return text
    .split(' ')
    .filter((s) => s.length > 0)
    .map((raw) => ({ raw, compact: toCompactForm(raw) }));
}

// 一个关键词的 LIKE 匹配形态：compact 有意义（非空且异于 raw）时 raw + compact 双 needle，否则只 raw
export function unitNeedles(unit: KeywordUnit): string[] {
  return unit.compact && unit.compact !== unit.raw ? [unit.raw, unit.compact] : [unit.raw];
}

// 2b 兜底切分：在 汉字/字母/数字 三类边界切开混排连打词（跨字段连打的零命中兜底）；单字母段视为编码前缀与相邻数字粘住不拆（p1001 不切），切不出两个部件维持 null；空词直接 null（调用方契约：输入须来自 toWordForm 分词，防御空串不崩）
export function splitMixedWord(word: string): string[] | null {
  if (!word) return null;
  const runs: Array<{ cls: 'han' | 'digit' | 'letter'; text: string }> = [];
  for (const ch of word) {
    const cls = HAS_HAN_RE.test(ch) ? 'han' : /[0-9]/.test(ch) ? 'digit' : 'letter';
    const last = runs[runs.length - 1];
    if (last && last.cls === cls) last.text += ch;
    else runs.push({ cls, text: ch });
  }
  const singleLetter = (r: { cls: string; text: string }) => r.cls === 'letter' && [...r.text].length < 2;
  const parts: string[] = [];
  let current = runs[0].text;
  for (let i = 0; i < runs.length - 1; i++) {
    if (singleLetter(runs[i]) || singleLetter(runs[i + 1])) {
      current += runs[i + 1].text;
    } else {
      parts.push(current);
      current = runs[i + 1].text;
    }
  }
  parts.push(current);
  const kept = parts.filter((p) => !(HAS_HAN_RE.test(p[0]) && [...p].length < 2));
  return kept.length >= 2 ? kept : null;
}
