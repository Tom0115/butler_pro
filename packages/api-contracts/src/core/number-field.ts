import { z } from 'zod';

// ---------------------------------------------------------------------------
// 数值主键 / 乐观锁版本号契约原语（2026-10-28）
// 单一来源：全仓 id 入参/出参与 version 一律走本文件，禁止再散写 z.number().int()。
// 散写会导致「一处有 positive/max、一处没有」的参差（品牌模块曾出现 BrandIdSchema.id
// 有 positive+max、BrandUpdateSchema.id 却裸 z.number().int()）。
//
// 为什么 id 必须 max(Number.MAX_SAFE_INTEGER)：wire 上 id 是 JS number，DB 的 BigInt
// 可达 2^63，但超过 2^53-1 在 JSON 解析/前端 number 上会丢精度——拿到一个"看起来对"
// 的 id 去改/删，实际指向另一条记录。这是真·生产事故点，故 max 不是装饰。
// ---------------------------------------------------------------------------

export const ID_MAX = Number.MAX_SAFE_INTEGER;

// 主键：正整数且不超安全范围（max 放最前：zod 的 .int() 在 v4 下会把超安全范围的大数
// 也判成"非整数"，先给 max 更准确的「超出安全范围」文案）
export function idField() {
  return z
    .number({ message: 'ID 须为数字' })
    .max(ID_MAX, 'ID 超出安全范围')
    .int('ID 须为整数')
    .positive('ID 须为正整数');
}

// 可缺省的主键（差量入参：undefined = 不传）
export function optionalIdField() {
  return idField().optional();
}

// 可为 null 的主键（如分类 parentId：null = 一级分类）
export function nullableIdField() {
  return idField().nullable();
}

// 乐观锁版本号：非负整数、不超安全范围（负数无意义，令牌绝不用 updatedAt，见坑 74）
// opts.minMessage 允许各域覆盖「<0」文案（如 expectedVersion 用「缺少版本信息」）
export function versionField(opts: { minMessage?: string } = {}) {
  return z
    .number({ message: '版本号须为数字' })
    .max(ID_MAX, '版本号超出安全范围')
    .int('版本号须为整数')
    .min(0, opts.minMessage ?? '版本号不能为负');
}

// 可缺省的版本号（如删除入参：带 = 看到即删，不带 = 无条件幂等删除）
export function optionalVersionField() {
  return versionField().optional();
}

// 主键数组（批量操作选中 id）：每个元素走 idField（正整数 + 安全上限），整体带 .max 上限，
// 末尾**按集合去重**——批量语义是"选中的这些行"，重复元素没有意义，而下游是按入参循环的
// （批量删除的 skipped 逐 id 拼），带重复会让响应与审计日志把同一行说两遍。
// 上限仍按去重前的长度判：它是"这一次请求最多能带多少个 id"的护栏，不是集合大小。
export function idListField(opts: { max: number; emptyMessage?: string; maxMessage?: string }) {
  return z
    .array(idField())
    .min(1, opts.emptyMessage ?? '请先选择')
    .max(opts.max, opts.maxMessage ?? `最多选择 ${opts.max} 项`)
    .transform((ids) => [...new Set(ids)]);
}

// 计数/序号（非负整数、不超安全范围）：删除行数、明细条数、token 版本等。
// label 只影响文案；语义独立于「主键」（允许 0，不含 positive）。
export function countField(label = '数量') {
  return z
    .number({ message: `${label}须为数字` })
    .max(ID_MAX, `${label}超出安全范围`)
    .int(`${label}须为整数`)
    .min(0, `${label}不能为负`);
}

// 排序号：非负整数、不超安全范围（与 countField 同构，语义独立便于单独配文案）
export function sortOrderField() {
  return countField('排序号');
}
