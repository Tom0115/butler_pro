// 全仓文本清洗域：不可见字符集登记表单源 + L0/L1 统一管线 + 身份白名单门 + 检索共享正则；规则与字段归类见 docs/conventions/backend.md §E——改这里之前先读那页。schema 工厂在同目录 text-field.ts。

const WORD_CONTENT_CLASS = '\\p{L}\\p{N}';
const HAN_SCRIPT_CLASS = '\\p{Script=Han}';

export const NON_WORD_RUN_RE = new RegExp(`[^${WORD_CONTENT_CLASS}]+`, 'gu');
const HAS_WORD_CHAR_RE = new RegExp(`[${WORD_CONTENT_CLASS}]`, 'u');
export const HAS_HAN_RE = new RegExp(`[${HAN_SCRIPT_CLASS}]`, 'u');
export const WHITESPACE_RUN_RE = /\s+/g;

const INVISIBLE_RANGE_PAIRS: Array<[number, number]> = [
  [0x007f, 0x009f],
  [0x202a, 0x202e],
];
const INVISIBLE_SINGLES = [0x200b, 0x200e, 0x200f, 0x2060, 0xfeff];

function codePointRange(lo: number, hi: number): string {
  const loText = `\\u${lo.toString(16).padStart(4, '0')}`;
  return lo === hi ? loText : `${loText}-\\u${hi.toString(16).padStart(4, '0')}`;
}

function invisibleClassBody(keepLF: boolean): string {
  const c0: Array<[number, number]> = keepLF
    ? [
        [0x0000, 0x0009],
        [0x000b, 0x001f],
      ]
    : [[0x0000, 0x001f]];
  return [
    ...c0.map(([lo, hi]) => codePointRange(lo, hi)),
    ...INVISIBLE_RANGE_PAIRS.map(([lo, hi]) => codePointRange(lo, hi)),
    ...INVISIBLE_SINGLES.map((c) => codePointRange(c, c)),
  ].join('');
}

const INVISIBLE_RE = new RegExp(`[${invisibleClassBody(false)}]`, 'g');
const INVISIBLE_KEEP_LF_RE = new RegExp(`[${invisibleClassBody(true)}]`, 'g');

const TAB_BREAKS_RE = /[\t\v\f]/g;
const ALL_BREAKS_RE = /[\t\n\v\f]/g;
const CR_RUN_RE = /\r\n?/g;

const FULLWIDTH_ALNUM_RE = /[\uFF10-\uFF19\uFF21-\uFF3A\uFF41-\uFF5A]/g;
const FULLWIDTH_PUNCT_RANGE_RE = /[\uFF01-\uFF5E]/g;
const IDEOGRAPHIC_SPACE_RE = /\u3000/g;

const IDENTIFIER_HAN_RANGE = '\\u4e00-\\u9fff';
const IDENTIFIER_ILLEGAL_RE = new RegExp(`[^\\x21-\\x7e${IDENTIFIER_HAN_RANGE}]`);

function cleanPipeline(
  raw: string,
  o: { keepLF: boolean; fold: (s: string) => string },
): string {
  const staged = raw
    .normalize('NFC')
    .replace(CR_RUN_RE, o.keepLF ? '\n' : ' ')
    .replace(o.keepLF ? TAB_BREAKS_RE : ALL_BREAKS_RE, ' ');
  return o.fold(staged.replace(o.keepLF ? INVISIBLE_KEEP_LF_RE : INVISIBLE_RE, ''));
}

function foldFullwidthAlnum(s: string): string {
  return s.replace(FULLWIDTH_ALNUM_RE, (ch) =>
    String.fromCharCode(ch.charCodeAt(0) - 0xfee0),
  );
}

export function stripInvisible(s: unknown): string {
  return typeof s === 'string' ? s.replace(INVISIBLE_RE, '') : '';
}

export function foldFullwidth(s: string): string {
  return s
    .replace(FULLWIDTH_PUNCT_RANGE_RE, (ch) =>
      String.fromCharCode(ch.charCodeAt(0) - 0xfee0),
    )
    .replace(IDEOGRAPHIC_SPACE_RE, ' ');
}

export function textPrelude(value: string): string {
  return cleanPipeline(value, { keepLF: false, fold: foldFullwidth });
}

export function toSingleLine(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return cleanPipeline(raw, { keepLF: false, fold: foldFullwidthAlnum })
    .replace(WHITESPACE_RUN_RE, ' ')
    .trim();
}

export function toMultiLine(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return cleanPipeline(raw, { keepLF: true, fold: foldFullwidthAlnum }).trim();
}

export function hasSearchableChar(s: string): boolean {
  return HAS_WORD_CHAR_RE.test(s);
}

export function isIdentifierCharset(s: string): boolean {
  return !IDENTIFIER_ILLEGAL_RE.test(s);
}
