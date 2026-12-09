import { z } from 'zod';

// 主键 / 乐观锁版本号 / 计数契约原语（单一来源：全仓 id 入参出参与 version 一律走本文件，禁止散写 z.number().int()——散写会导致一处有 positive/max、一处没有，由 scripts/check-id-field.mjs 与 scripts/check-wire-id.mjs 钉死）。
// id 在 wire 上是十进制字符串：DB 的 BigInt 可达 2^63，而 JS number 超 2^53-1 会丢精度，拿「看起来对」的 id 去改删会指向另一条记录。string 是唯一无损的 JSON 表示；服务端内部仍用 bigint，由 common/utils/wire-id.ts 的 toDbId/toWireId 在两边界转换。

export const ID_MAX = Number.MAX_SAFE_INTEGER;
export const DB_ID_MAX = 9223372036854775807n;

const WIRE_ID = /^[1-9]\d{0,18}$/;

export const ID_SHAPE_MESSAGE = 'ID 格式不正确';
export const ID_RANGE_MESSAGE = 'ID 超出范围';

export function isWireIdShape(value: string): boolean {
  return WIRE_ID.test(value);
}

// 主键：规范十进制字符串（无符号、无前导零、1~19 位、不超 bigint 上限）。非 string 输入（含 number）直接按格式错误拒绝——number 的精度损失在进入校验前就已经发生；opts.message 供「请选择单位」这类必选下拉覆盖文案。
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

// 可缺省的主键（差量入参：undefined = 不传）
export function optionalIdField() {
  return idField().optional();
}

// 可为 null 的主键（如分类 parentId：null = 一级分类）
export function nullableIdField() {
  return idField().nullable();
}

// 乐观锁版本号：非负整数、不超安全范围（令牌绝不用 updatedAt）；opts.minMessage 允许各域覆盖「<0」文案（如 expectedVersion 用「缺少版本信息」）
export function versionField(opts: { minMessage?: string } = {}) {
  return z
    .number({ message: '版本号须为数字' })
    .max(ID_MAX, '版本号超出安全范围')
    .int('版本号须为整数')
    .min(0, opts.minMessage ?? '版本号不能为负');
}

// 主键数组（批量操作选中 id）：每个元素走 idField，整体带 .max 上限，末尾按集合去重——批量语义是「选中的这些行」，重复元素会让响应与审计把同一行说两遍；上限按去重前长度判（护栏是「一次请求最多带多少个 id」，不是集合大小）。
export function idListField(opts: { max: number; emptyMessage?: string; maxMessage?: string }) {
  return z
    .array(idField())
    .min(1, opts.emptyMessage ?? '请先选择')
    .max(opts.max, opts.maxMessage ?? `最多选择 ${opts.max} 项`)
    .transform((ids) => [...new Set(ids)]);
}

// 计数/序号（非负整数、不超安全范围）：删除行数、明细条数、token 版本等；label 只影响文案，语义独立于「主键」（允许 0，不含 positive）
export function countField(label = '数量') {
  return z
    .number({ message: `${label}须为数字` })
    .max(ID_MAX, `${label}超出安全范围`)
    .int(`${label}须为整数`)
    .min(0, `${label}不能为负`);
}
