import { h } from 'vue';
import type { VNode } from 'vue';

export function splitKeywords(keyword: string): string[] {
  return keyword.split(/\s+/).filter(Boolean);
}

interface HighlightSeg {
  text: string;
  hit: boolean;
}

function highlightSegs(text: string, tokens: string[]): HighlightSeg[] | null {
  const words = tokens.filter((t) => t !== '');
  if (!text || !words.length) return null;
  const lower = text.toLowerCase();
  const segs: Array<{ start: number; end: number }> = [];
  for (const w of words) {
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

export function highlightText(text: string, tokens: string[]): string | VNode {
  const segs = highlightSegs(text, tokens);
  if (!segs) return text;
  return h(
    'span',
    segs.map((s) => (s.hit ? h('span', { class: 'sg-hl' }, s.text) : s.text)),
  );
}
