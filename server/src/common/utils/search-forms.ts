import { pinyin } from 'pinyin-pro';
import { foldFullwidth, NON_WORD_RUN_RE, stripInvisible } from '@butler/api-contracts';

// 关键词归一（严格档）：词内容白名单单源 text-field 的 \p{L}\p{N}（任何文字的字母与数字是词，其余整段成墙）+ NFC 与 L0/编码门对齐——供词袋、拼音展开与查询降级分词用
export function normalize(raw: string): string {
  return foldFullwidth(stripInvisible(raw.replace(/[\t\n\r\v\f]/g, ' ').normalize('NFC')))
    .replace(NON_WORD_RUN_RE, ' ')
    .toLowerCase()
    .trim();
}

export type SearchForms = { raw: string; compact: string; words: string[] };

// 宽松归一（raw 档）：保符号、空白压缩、小写——精确阶段 LIKE 匹配的形态
export function toRawForm(value: string): string {
  return foldFullwidth(stripInvisible(value.replace(/[\t\n\r\v\f]/g, ' ')))
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

// 紧排形态（compact 档）：去符号只留小写字母数字汉字——加速档匹配用
export function toCompactForm(raw: string): string {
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

// 全量形态展开：归一词 + 全拼 + 首字母，展开串各补紧排变体（空界继承建档习惯，不紧排则连打不中）；仅含汉字才做拼音
function expandTerm(term: string): string[] {
  const results = new Set<string>();
  const clean = normalize(term);
  if (clean) results.add(clean);
  if (/[\p{Script=Han}]/u.test(term)) {
    const full = normalize(pinyin(term, { toneType: 'none', type: 'array', nonZh: 'consecutive' }).join(''));
    const abbr = normalize(pinyin(term, { pattern: 'first', toneType: 'none', type: 'array', nonZh: 'consecutive' }).join(''));
    if (full) {
      results.add(full);
      results.add(toCompactForm(full));
    }
    if (abbr) {
      results.add(abbr);
      results.add(toCompactForm(abbr));
    }
  }
  return [...results];
}

// 首字母模式展开：归一词 + 首字母 + 其紧排变体（省体积档，不做全拼）
function expandTermInitials(term: string): string[] {
  const results = new Set<string>();
  const clean = normalize(term);
  if (clean) results.add(clean);
  if (/[\p{Script=Han}]/u.test(term)) {
    const abbr = normalize(pinyin(term, { pattern: 'first', toneType: 'none', type: 'array', nonZh: 'consecutive' }).join(''));
    if (abbr) {
      results.add(abbr);
      results.add(toCompactForm(abbr));
    }
  }
  return [...results];
}

// 多词汇成词袋：逐词取三形态、去重、空格连接——各域 search_text 拼装件的唯一底座
export function buildSearchBag(terms: Array<string | null | undefined>, pinyinMode: 'full' | 'initials'): string {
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

// 商品四形态的拼音档：全拼/首字母各收口为紧排串（查询词永不含空格，紧排是唯一可达形态），不含汉字返回 null
export function expandPinyinCompact(raw: string): { full: string; abbr: string } | null {
  if (!/[\p{Script=Han}]/u.test(raw)) return null;
  const full = toCompactForm(normalize(pinyin(raw, { toneType: 'none', type: 'array', nonZh: 'consecutive' }).join('')));
  const abbr = toCompactForm(
    normalize(pinyin(raw, { pattern: 'first', toneType: 'none', type: 'array', nonZh: 'consecutive' }).join('')),
  );
  return { full, abbr };
}

// 单字段四形态：raw 保符号 + compact 连写 + 全拼紧排 + 首字母紧排；展开串 <2 字符丢弃（单字首字母噪声），raw/compact 不受此限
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

// 子串裁剪：被任一其他 token 包含的 token 恒可删（子串匹配下命中行为完全一致），保留首次出现顺序
export function dedupeSubsumed(tokens: string[]): string[] {
  const unique = [...new Set(tokens.filter(Boolean))];
  return unique.filter((t) => !unique.some((o) => o !== t && o.includes(t)));
}

