import { z } from 'zod';
import { TEXT_LIMITS } from './text-limits.js';

// 全仓输入文本的清洗工厂：L0 cleanText → L1 单行/多行 → L2 角色（身份白名单 / 名称 / 自由文本）；规则与字段归类见 docs/conventions/backend.md——改这里之前先读那页。

const WORD_CONTENT_CLASS = '\\p{L}\\p{N}';
const HAN_SCRIPT_CLASS = '\\p{Script=Han}';

export const NON_WORD_RUN_RE = new RegExp(`[^${WORD_CONTENT_CLASS}]+`, 'gu');
export const HAS_WORD_CHAR_RE = new RegExp(`[${WORD_CONTENT_CLASS}]`, 'u');
export const HAS_HAN_RE = new RegExp(`[${HAN_SCRIPT_CLASS}]`, 'u');

// 单行域断行族（\t\n\r\v\f → 空格；坑 145：它们是分隔符，变空格不删除）——toSingleLine 与搜索归一件共用的单一来源
export const SINGLELINE_BREAK_RE = /[\t\n\r\v\f]/g;
// 空白连段（\s+ → 单空格，坑 145 同源：空白是分隔不是内容）——toSingleLine 与搜索 raw 档共用的单一来源
export const WHITESPACE_RUN_RE = /\s+/g;

const INVISIBLE_RE = /[\u0000-\u001F\u007F-\u009F\u200B\u200E\u200F\u202A-\u202E\u2060\uFEFF]/g;
const FULLWIDTH_ALNUM_RE = /[\uFF10-\uFF19\uFF21-\uFF3A\uFF41-\uFF5A]/g;
const MULTILINE_KEEP_LF_RE =
  /[\u0000-\u0009\u000B\u000C\u000E-\u001F\u007F-\u009F\u200B\u200E\u200F\u202A-\u202E\u2060\uFEFF]/g;
const IDENTIFIER_ILLEGAL_RE = /[^\x21-\x7E\u4E00-\u9FFF]/;

// 剥不可见字符（控制符、零宽族），保留 ZWJ/ZWNJ 以免拆散 emoji 组合；形参 unknown 防漏管道的 500。
export function stripInvisible(s: unknown): string {
  return typeof s === 'string' ? s.replace(INVISIBLE_RE, '') : '';
}

// 全角字母数字 → 半角（全角标点与全角空格不动）。
function foldFullwidthAlnum(s: string): string {
  return s.replace(FULLWIDTH_ALNUM_RE, (ch) =>
    String.fromCharCode(ch.charCodeAt(0) - 0xfee0),
  );
}

// 全角整段 → 半角（含标点与全角空格）：给编码归一与派生数据用，自由文本不用。
export function foldFullwidth(s: string): string {
  return s
    .replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/\u3000/g, ' ');
}

export function prepareDerivedText(value: string): string {
  return foldFullwidth(
    stripInvisible(value.replace(SINGLELINE_BREAK_RE, ' ').normalize('NFC')),
  );
}

// 是否含词内容字符（\p{L}\p{N}，搜索分词白名单的单源定义）：名称不再用它当门；商品编码仍用它——身份值要能区分，`!!!` 与 `???` 在单据上手抄会混。charset 门先拦，本类比身份字符集宽出的部分（希腊/西里尔/全角数字/①）在编码宇宙内不可达，换源对编码门零行为变化。
export function hasSearchableChar(s: string): boolean {
  return HAS_WORD_CHAR_RE.test(s);
}

// 身份字段白名单：半角可打印 ASCII（不含空格）+ 汉字，越界一律拒。
export function isIdentifierCharset(s: string): boolean {
  return !IDENTIFIER_ILLEGAL_RE.test(s);
}

// L0：NFC + 剥不可见 + 全角字母数字转半角 + trim，所有文本的第一段。
function cleanText(raw: unknown): string {
  return typeof raw === 'string'
    ? foldFullwidthAlnum(stripInvisible(raw.normalize('NFC'))).trim()
    : '';
}

// L1 单行：换行/制表先变空格再压空白（空格是分隔符，直接删会把词粘死）。
export function toSingleLine(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return cleanText(raw.replace(SINGLELINE_BREAK_RE, ' '))
    .replace(WHITESPACE_RUN_RE, ' ')
    .trim();
}

// L1 多行：保留 \n（换行是语义），CRLF→LF，制表变空格，不压内部空白、不合并空行。
export function toMultiLine(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return foldFullwidthAlnum(
    raw
      .normalize('NFC')
      .replace(/\r\n?/g, '\n')
      .replace(/[\t\v\f]/g, ' ')
      .replace(MULTILINE_KEEP_LF_RE, ''),
  ).trim();
}

// 必填单行（名称/用户名/别名等）：L1 单行 + 长度，label 直接进文案（名称字段传「商品名称」）；已删掉「至少一个可检索字符」这道门——三形态索引里的 raw 保留符号，纯符号名（★★★）也能被精确阶段搜到，剩下的「难辨认」是业务/界面该管的事，不该让建档失败
export function requiredTextField(
  label: string,
  max: number,
  opts?: { min?: number; minMessage?: string; maxMessage?: string },
) {
  const min = opts?.min ?? 1;
  return z
    .string()
    .transform((s) => toSingleLine(s))
    .pipe(
      z
        .string()
        .min(min, opts?.minMessage ?? `请输入${label}`)
        .max(max, opts?.maxMessage ?? `${label}最长 ${max} 个字符`),
    );
}

// 机器值必填（用户名/登录名）：L1 单行后去掉全部空白（含全角空格），长度护栏保留（空白会让人误以为可重名/可登录）。
export function tightTextField(
  label: string,
  max: number,
  opts?: { min?: number; minMessage?: string; maxMessage?: string },
) {
  const min = opts?.min ?? 1;
  return z
    .string()
    .transform((s) => toSingleLine(s).replace(WHITESPACE_RUN_RE, ''))
    .pipe(
      z
        .string()
        .min(min, opts?.minMessage ?? `请输入${label}`)
        .max(max, opts?.maxMessage ?? `${label}最长 ${max} 个字符`),
    );
}

// 可空短文本（规格等）：L1 单行 + 长度，空串归一 null。
export function nullableTextField(label: string, max: number) {
  return z
    .string()
    .transform((s) => toSingleLine(s))
    .pipe(z.string().max(max, `${label}最长 ${max} 个字符`))
    .transform((s) => s || null)
    .nullable();
}

// 可空"机器值/联系方式"（电话/税号/微信/账号/邮箱）：L1 单行后去掉全部空白（含全角空格），空串归一 null。
export function nullableTightTextField(label: string, max: number) {
  return z
    .string()
    .transform((s) => toSingleLine(s).replace(WHITESPACE_RUN_RE, ''))
    .pipe(z.string().max(max, `${label}最长 ${max} 个字符`))
    .transform((s) => s || null)
    .nullable();
}

// 可空多行（备注等）：L1 多行 + 长度，空串归一 null。
export function nullableTextAreaField(label: string, max: number) {
  return z
    .string()
    .transform((s) => toMultiLine(s))
    .pipe(z.string().max(max, `${label}最长 ${max} 个字符`))
    .transform((s) => s || null)
    .nullable();
}

// 导入列（允许空串：空表示该列没提供）：L1 单行 + 长度。
export function importColumn(label: string, max: number) {
  return z
    .string()
    .transform((s) => toSingleLine(s))
    .pipe(z.string().max(max, `${label}最长 ${max} 个字符`));
}

// 查询关键词：L1 单行（粘贴多列不粘词），缺省档 = TEXT_LIMITS.searchKeyword（全站统一：列表/详情/下拉同关键词同档，防联动请求被档差拒掉），falsy 表示不过滤。
export function searchKeyword(max: number = TEXT_LIMITS.searchKeyword) {
  return z
    .string()
    .transform((s) => toSingleLine(s))
    .pipe(z.string().max(max, `关键字最长 ${max} 个字符`))
    .optional();
}
