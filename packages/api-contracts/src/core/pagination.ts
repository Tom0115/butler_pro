import { z } from 'zod';

// 公共分页 schema：入参 page/pageSize → 输出 { list, total }；放独立文件避免与 index 循环依赖。

// pageSize 上限/默认值 = 跨端唯一来源：前端「导出全量」按 PAGE_SIZE_MAX 逐页拉取，禁止在前端另写 100（铁律 4）。
export const PAGE_SIZE_MAX = 100;
export const PAGE_SIZE_DEFAULT = 20;
// 页码上限：page 无上限时 (page-1)*pageSize 会溢出安全整数或产生巨型 OFFSET（→ 500 或慢查询）。
// 配合 pageSize ≤ 100，skip 上限约 100 万，超出直接给校验错误而不是让 DB 扫。
export const PAGE_MAX = 10_000;

// 分页入参文案写全：zod 裸 min/max 会吐英文原文且经 ZodValidationPipe / defineApi 原样进用户可见提示；coerce.number 的类型层文案也要写——'x' 先被 coerce 成 NaN，撞的是「不是数字」而不是 int/min。
export const PageQuerySchema = z.object({
  page: z.coerce
    .number({ message: '页码须为数字' })
    .int('页码须为整数')
    .min(1, '页码最小为 1')
    .max(PAGE_MAX, `页码最大为 ${PAGE_MAX}`)
    .default(1),
  pageSize: z.coerce
    .number({ message: '每页条数须为数字' })
    .int('每页条数须为整数')
    .min(1, '每页至少 1 条')
    .max(PAGE_SIZE_MAX, `每页最多 ${PAGE_SIZE_MAX} 条`)
    .default(PAGE_SIZE_DEFAULT),
});

export type PageQuery = z.infer<typeof PageQuerySchema>;

export function PageResultSchema<T extends z.ZodType>(item: T) {
  return z.object({ list: z.array(item), total: z.number() });
}
