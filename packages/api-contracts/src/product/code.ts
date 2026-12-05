import { z } from 'zod';
import { hasSearchableChar, isIdentifierCharset, textPrelude } from '../core/text-field.js';
import { TEXT_LIMITS } from '../core/text-limits.js';

// ---------------- 编码 ----------------

export const AUTO_CODE_PREFIX = 'P';
export const AUTO_CODE_MAX_DIGITS = 18;
export const AUTO_CODE_SEQ_START = 1000;
export const AUTO_CODE_RESERVED_PATTERN = new RegExp(`^${AUTO_CODE_PREFIX}[0-9]+$`, 'i');
export const AUTO_CODE_WATERMARK_PATTERN = `^${AUTO_CODE_PREFIX}[0-9]{1,${AUTO_CODE_MAX_DIGITS}}$`;
export const AUTO_CODE_RESERVED_MESSAGE = `以 ${AUTO_CODE_PREFIX} 开头的纯数字是系统自动编码，请换一个`;

export function normalizeCodeInput(raw: string): string {
  return textPrelude(raw).trim();
}

export const CODE_SPACE_MESSAGE = '不能包含空格';
export const IDENTIFIER_CHARSET_MESSAGE = '只能使用半角字母、数字、符号和汉字';
export const CODE_NEEDS_CHAR_MESSAGE = '至少要有一个字母、数字或汉字';

export function codeIssue(s: string): string | null {
  if (/\s/.test(s)) return CODE_SPACE_MESSAGE;
  if (!isIdentifierCharset(s)) return IDENTIFIER_CHARSET_MESSAGE;
  if (!hasSearchableChar(s)) return CODE_NEEDS_CHAR_MESSAGE;
  return null;
}

export function isReservedAutoCode(raw: string): boolean {
  return AUTO_CODE_RESERVED_PATTERN.test(normalizeCodeInput(raw));
}

export const codeText = z
  .string()
  .transform(normalizeCodeInput)
  .pipe(
    z
      .string()
      .max(TEXT_LIMITS.productCode, `商品编码最长 ${TEXT_LIMITS.productCode} 位`)
      .superRefine((s, ctx) => {
        if (s === '') return;
        const issue = codeIssue(s);
        if (issue) ctx.addIssue({ code: 'custom', message: `商品编码${issue}` });
      }),
  );

export const editCodeField = codeText.pipe(z.string().min(1, '请输入商品编码'));

export const createCodeField = codeText
  .refine((s) => !isReservedAutoCode(s), AUTO_CODE_RESERVED_MESSAGE)
  .transform((s) => (s === '' ? undefined : s))
  .optional();
