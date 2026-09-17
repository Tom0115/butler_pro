import { h } from 'vue';
import type { VNode } from 'vue';
import type { EntrySuggest } from './types';

// 声明带 Item 类型推导的候选配置：列定义里存的是擦除后的 EntrySuggest（表格不关心 Item 是什么），
// 消费方写 search/render/onPick 时仍有完整的 Item 类型提示
export function defineSuggest<Item>(config: EntrySuggest<Item>): EntrySuggest {
  return config as unknown as EntrySuggest;
}

// 候选下拉的命中词高亮（EntryTable 通用层能力，作用于 key 直取的纯文本列）。
// 分词与搜索侧约定一致：按空白切分、各词全命中（服务端 search_text 分词 AND / 演示页同款）
export function splitKeywords(keyword: string): string[] {
  return keyword.split(/\s+/).filter(Boolean);
}

interface HighlightSeg {
  text: string;
  hit: boolean;
}

// 把文本按命中词切段（大小写不敏感；多词命中区间排序合并，重叠/相邻不重复着色）。
// 无命中或无关键词返回 null，调用方走纯文本路径，不为空转多包一层节点
export function highlightSegs(text: string, tokens: string[]): HighlightSeg[] | null {
  if (!text || !tokens.length) return null;
  const lower = text.toLowerCase();
  const segs: Array<{ start: number; end: number }> = [];
  for (const w of tokens) {
    const lw = w.toLowerCase();
    for (let i = lower.indexOf(lw); i !== -1; i = lower.indexOf(lw, i + lw.length)) {
      segs.push({ start: i, end: i + lw.length });
    }
  }
  if (!segs.length) return null;
  segs.sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: Array<{ start: number; end: number }> = [];
  for (const s of segs) {
    const last = merged[merged.length - 1];
    if (last && s.start <= last.end) last.end = Math.max(last.end, s.end);
    else merged.push({ start: s.start, end: s.end });
  }
  const parts: HighlightSeg[] = [];
  let pos = 0;
  for (const m of merged) {
    if (m.start > pos) parts.push({ text: text.slice(pos, m.start), hit: false });
    parts.push({ text: text.slice(m.start, m.end), hit: true });
    pos = m.end;
  }
  if (pos < text.length) parts.push({ text: text.slice(pos), hit: false });
  return parts;
}

// 文本 + 关键词 → 纯文本或带 .sg-hl 标记的 VNode（样式在 EntryTable 的下拉样式内）；
// 返回类型收窄为 string | VNode，可直接作 h() 的 children
export function highlightText(text: string, tokens: string[]): string | VNode {
  const segs = highlightSegs(text, tokens);
  if (!segs) return text;
  return h(
    'span',
    segs.map((s) => (s.hit ? h('span', { class: 'sg-hl' }, s.text) : s.text)),
  );
}
