import { pinyin } from 'pinyin-pro';
import {
  HAS_HAN_RE,
  NON_WORD_RUN_RE,
  textPrelude,
  WHITESPACE_RUN_RE,
} from '@butler/api-contracts';

const MIN_PINYIN_TOKEN_LENGTH = 2;
const PINYIN_UE_TO_V_RE = /ü/g;

// raw 档归一（保符号基线）：textPrelude 前奏（断行变空格 → NFC → 剥不可见 → 折全角）→ 空白压成单空格 → 去首尾 → 小写；产出各域 blob 的 raw token 与精确阶段 needle
export function toRawForm(value: string): string {
  return textPrelude(value).replace(WHITESPACE_RUN_RE, ' ').trim().toLowerCase();
}

// 词串档归一（弃符号）：raw 档基线 + 符号整段成墙（\p{L}\p{N} 单源 text-field）——产出回退分词与 2b needle
export function toWordForm(raw: string): string {
  return toRawForm(raw).replace(NON_WORD_RUN_RE, ' ').trim();
}

// compact 档 = 词串去墙：与 toWordForm 同一条管线，仅把词边界（空格）删掉——blob 的紧排 token，供省符号连打命中与 spec_norm/排序 spec 档
export function toCompactForm(value: string): string {
  return toWordForm(value).replace(WHITESPACE_RUN_RE, '');
}

// 拼音档展开：无汉字直接返回 null；有汉字时全拼/首字母各走「pinyin 逐字转换（非汉字原样透传）→ ü→v 收口（键盘 v 惯例，lv/nv 必须可命中）→ compact 收口」同一条流水线——产出 buildFieldTokens 的全拼/首字母两 token
export function expandPinyinCompact(raw: string): { full: string; abbr: string } | null {
  if (!HAS_HAN_RE.test(raw)) return null;
  const full = toCompactForm(
    pinyin(raw, { toneType: 'none', type: 'array', nonZh: 'consecutive' })
      .join('')
      .replace(PINYIN_UE_TO_V_RE, 'v'),
  );
  const abbr = toCompactForm(
    pinyin(raw, {
      pattern: 'first',
      toneType: 'none',
      type: 'array',
      nonZh: 'consecutive',
    })
      .join('')
      .replace(PINYIN_UE_TO_V_RE, 'v'),
  );
  return { full, abbr };
}

// 单字段四形态：toRawForm 出 raw → toCompactForm 出 compact（与 raw 同形则不重复）→ expandPinyinCompact 出全拼/首字母（<MIN_PINYIN_TOKEN_LENGTH 字符丢弃，raw/compact 不受此限）——全站四个 blob 拼装件（商品/客户/品牌/行项目）的逐字段原料
export function buildFieldTokens(value: string): string[] {
  const raw = toRawForm(value);
  if (!raw) return [];
  const tokens = [raw];
  const compact = toCompactForm(raw);
  if (compact && compact !== raw) tokens.push(compact);
  const expansions = expandPinyinCompact(raw);
  if (expansions) {
    if (expansions.full.length >= MIN_PINYIN_TOKEN_LENGTH) tokens.push(expansions.full);
    if (expansions.abbr.length >= MIN_PINYIN_TOKEN_LENGTH) tokens.push(expansions.abbr);
  }
  return tokens;
}

// 子串裁剪：Set 去空去重 → 删掉被任一其他 token 包含的 token（子串匹配下命中行为恒等）→ 保留首次出现顺序——四个 blob 拼装件的收口步
export function dedupeSubsumed(tokens: string[]): string[] {
  const unique = [...new Set(tokens.filter(Boolean))];
  return unique.filter((t) => !unique.some((o) => o !== t && o.includes(t)));
}
