import { pinyin } from 'pinyin-pro';
import {
  foldFullwidth,
  NON_WORD_CHAR_RE,
  NON_WORD_RUN_RE,
  SINGLELINE_BREAK_RE,
  stripInvisible,
} from '@butler/api-contracts';

// 关键词归一：换行制表变空格 → NFC 合成 → 剥不可见 → 折全角 → 非\p{L}\p{N}连续段换成一个空格 → 小写 → 去首尾；供 splitKeywords 回退分词与拼音展开串清洗
export function normalize(raw: string): string {
  return foldFullwidth(stripInvisible(raw.replace(SINGLELINE_BREAK_RE, ' ').normalize('NFC')))
    .replace(NON_WORD_RUN_RE, ' ')
    .toLowerCase()
    .trim();
}

// raw 档归一：换行制表变空格 → 剥不可见 → 折全角 → 空白压成单空格 → 去首尾 → 小写（**保符号**）；产出各域 blob 的 raw token 与 compactKey 前置
export function toRawForm(value: string): string {
  return foldFullwidth(stripInvisible(value.replace(SINGLELINE_BREAK_RE, ' ')))
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

// compact 档：小写 → 折全角 → 删全部非词内容字符（\p{L}\p{N} 单源 text-field，符号/空格/非本族文字一并删除）——产出各域 blob 的 compact token，供省符号连打命中与 compactKey/spec_norm 判定
export function toCompactForm(value: string): string {
  return foldFullwidth(value.toLowerCase()).replace(NON_WORD_CHAR_RE, '');
}

// 紧排判重键：compact 档直接收口（自足版已内含小写/折全角）——产出商品 spec_norm 落库值与 relevanceOrderSql 的 spec 精确/前缀档 needle
export function compactKey(value: string): string {
  return toCompactForm(value);
}

// 拼音档展开：无汉字直接返回 null；有汉字时全拼/首字母各走「pinyin 逐字转换（非汉字原样透传）→ normalize 洗 → compact 收口」同一条流水线——产出 buildFieldTokens 的全拼/首字母两 token
export function expandPinyinCompact(raw: string): { full: string; abbr: string } | null {
  if (!/[\p{Script=Han}]/u.test(raw)) return null;
  const full = toCompactForm(normalize(pinyin(raw, { toneType: 'none', type: 'array', nonZh: 'consecutive' }).join('')));
  const abbr = toCompactForm(
    normalize(pinyin(raw, { pattern: 'first', toneType: 'none', type: 'array', nonZh: 'consecutive' }).join('')),
  );
  return { full, abbr };
}

// 单字段四形态：toRawForm 出 raw → toCompactForm 出 compact（与 raw 同形则不重复）→ expandPinyinCompact 出全拼/首字母（<2 字符丢弃，raw/compact 不受此限）——全站四个 blob 拼装件（商品/客户/品牌/行项目）的逐字段原料
export function buildFieldTokens(value: string): string[] {
  const raw = toRawForm(value);
  if (!raw) return [];
  const tokens = [raw];
  const compact = toCompactForm(raw);
  if (compact && compact !== raw) tokens.push(compact);
  const expansions = expandPinyinCompact(raw);
  if (expansions) {
    if (expansions.full.length >= 2) tokens.push(expansions.full);
    if (expansions.abbr.length >= 2) tokens.push(expansions.abbr);
  }
  return tokens;
}

// 子串裁剪：Set 去空去重 → 删掉被任一其他 token 包含的 token（子串匹配下命中行为恒等）→ 保留首次出现顺序——四个 blob 拼装件的收口步
export function dedupeSubsumed(tokens: string[]): string[] {
  const unique = [...new Set(tokens.filter(Boolean))];
  return unique.filter((t) => !unique.some((o) => o !== t && o.includes(t)));
}
