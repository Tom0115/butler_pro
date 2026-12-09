// 全仓输入文本 schema 工厂（L1 清洗 + 长度 + 空值策略的七形态）；清洗原语与归一件在同目录 text-clean.ts，规则与字段归类见 docs/conventions/backend.md §E——改这里之前先读那页。

import { z } from 'zod';
import { toMultiLine, toSingleLine, WHITESPACE_RUN_RE } from './text-clean.js';
import { TEXT_LIMITS } from './text-limits.js';

function stripAllWhitespace(s: string): string {
  return s.replace(WHITESPACE_RUN_RE, '');
}

function tightClean(s: string): string {
  return stripAllWhitespace(toSingleLine(s));
}

function makeTextField(o: {
  label: string;
  clean: (s: string) => string;
  max: number;
  min?: number;
  minMessage?: string;
  maxMessage?: string;
}) {
  let checked = z.string().max(o.max, o.maxMessage ?? `${o.label}最长 ${o.max} 个字符`);
  if (o.min !== undefined) {
    checked = checked.min(
      o.min,
      o.minMessage ??
        (o.min > 1 ? `${o.label}至少 ${o.min} 个字符` : `请输入${o.label}`),
    );
  }
  return z.string().transform(o.clean).pipe(checked);
}

function toNullable(schema: ReturnType<typeof makeTextField>) {
  return schema.transform((s) => s || null).nullable();
}

export function requiredTextField(
  label: string,
  max: number,
  opts?: { min?: number; minMessage?: string; maxMessage?: string },
) {
  return makeTextField({
    label,
    clean: toSingleLine,
    max,
    min: opts?.min ?? 1,
    minMessage: opts?.minMessage,
    maxMessage: opts?.maxMessage,
  });
}

export function tightTextField(
  label: string,
  max: number,
  opts?: { min?: number; minMessage?: string; maxMessage?: string },
) {
  return makeTextField({
    label,
    clean: tightClean,
    max,
    min: opts?.min ?? 1,
    minMessage: opts?.minMessage,
    maxMessage: opts?.maxMessage,
  });
}

export function nullableTextField(label: string, max: number) {
  return toNullable(makeTextField({ label, clean: toSingleLine, max }));
}

export function nullableTightTextField(label: string, max: number) {
  return toNullable(makeTextField({ label, clean: tightClean, max }));
}

export function nullableTextAreaField(label: string, max: number) {
  return toNullable(makeTextField({ label, clean: toMultiLine, max }));
}

export function importColumn(label: string, max: number) {
  return makeTextField({ label, clean: toSingleLine, max });
}

export function searchKeyword(max: number = TEXT_LIMITS.searchKeyword) {
  return makeTextField({ label: '关键字', clean: toSingleLine, max }).optional();
}
