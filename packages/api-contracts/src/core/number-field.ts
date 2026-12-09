// 全仓 id / version / count 契约原语（单一来源，禁止散写 z.number().int()——由 scripts/check-id-field.mjs、scripts/check-wire-id.mjs 与 src/tests/field-primitive-guard.test.ts 钉死；wire id 为何是十进制字符串、version 为何禁 updatedAt，登记见 docs/conventions/backend.md §E——改这里之前先读那页）。

import { z } from 'zod';

export const ID_MAX = Number.MAX_SAFE_INTEGER;
export const DB_ID_MAX = 9223372036854775807n;

const WIRE_ID = /^[1-9]\d{0,18}$/;

export const ID_SHAPE_MESSAGE = 'ID 格式不正确';
export const ID_RANGE_MESSAGE = 'ID 超出范围';

function makeNonNegIntField(label: string, opts: { minMessage?: string } = {}) {
  return z
    .number({ message: `${label}须为数字` })
    .max(ID_MAX, `${label}超出安全范围`)
    .int(`${label}须为整数`)
    .min(0, opts.minMessage ?? `${label}不能为负`);
}

export function isWireIdShape(value: string): boolean {
  return WIRE_ID.test(value);
}

export function idField(opts: { message?: string } = {}) {
  const message = opts.message ?? ID_SHAPE_MESSAGE;
  return z
    .string({ message })
    .superRefine((value, ctx) => {
      if (!isWireIdShape(value)) {
        ctx.addIssue({ code: 'custom', message });
        return;
      }
      if (BigInt(value) > DB_ID_MAX) {
        ctx.addIssue({ code: 'custom', message: ID_RANGE_MESSAGE });
      }
    });
}

export function optionalIdField(opts: { message?: string } = {}) {
  return idField(opts).optional();
}

export function nullableIdField(opts: { message?: string } = {}) {
  return idField(opts).nullable();
}

export function idListField(opts: { max: number; emptyMessage?: string; maxMessage?: string }) {
  return z
    .array(idField())
    .min(1, opts.emptyMessage ?? '请先选择')
    .max(opts.max, opts.maxMessage ?? `最多选择 ${opts.max} 项`)
    .transform((ids) => [...new Set(ids)]);
}

export function versionField(opts: { minMessage?: string } = {}) {
  return makeNonNegIntField('版本号', opts);
}

export function countField(label = '数量') {
  return makeNonNegIntField(label);
}
