import { z } from 'zod';

// ---------------------------------------------------------------------------
// 公共分页 schema（page/pageSize → { list, total }）——放独立文件避免与 index 循环依赖
// ---------------------------------------------------------------------------

// 契约 pageSize 上限/默认值——跨端唯一来源。前端「导出全量」按 PAGE_SIZE_MAX 逐页拉取，
// 禁止在前端另写 100（AGENTS 铁律 4：跨端常量唯一来源 = api-contracts）。
export const PAGE_SIZE_MAX = 100;
export const PAGE_SIZE_DEFAULT = 20;

// 分页入参：文案写全（2026-10-26）——zod 裸 min/max 会吐英文原文，而它经
// ZodValidationPipe / 前端 defineApi 原样进用户可见提示。
// coerce.number 的**类型层**文案也要写：'x' 这类输入先被 coerce 成 NaN，
// 撞的是"不是数字"而不是 int/min，只写 .int() 的文案拦不住它
export const PageQuerySchema = z.object({
  page: z.coerce
    .number({ message: '页码须为数字' })
    .int('页码须为整数')
    .min(1, '页码最小为 1')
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

export interface Endpoint<
  B extends z.ZodType | undefined = undefined,
  R extends z.ZodType | undefined = undefined,
> {
  method: 'GET' | 'POST';
  path: string;
  bodySchema?: B;
  responseSchema?: R;
}

export function defineEndpoint<
  const M extends 'GET' | 'POST',
  B extends z.ZodType | undefined = undefined,
  R extends z.ZodType | undefined = undefined,
>(method: M, path: string, cfg: { body?: B; response?: R }): Endpoint<B, R> {
  return { method, path, bodySchema: cfg.body, responseSchema: cfg.response };
}

// 从 Endpoint 推导入参/出参（bodySchema/responseSchema 为可选属性，需先 Exclude undefined）。
// 入参用 z.input（调用方给的是 parse 前的对象——带 .default() 的字段在 output 类型里
// 是必填，在 input 里才可选；2026-10-26 修正：此前推 output，e2e 契约化 typecheck
// 上线时被字段必填性假阳性暴露）。出参仍是 output（parse 后消费方拿到的是归一态）。
export type InferBody<E> = E extends { bodySchema?: infer B }
  ? Exclude<B, undefined> extends z.ZodType<unknown, infer I>
    ? I
    : undefined
  : undefined;

export type InferResponse<E> = E extends { responseSchema?: infer R }
  ? Exclude<R, undefined> extends z.ZodType<infer T>
    ? T
    : unknown
  : unknown;

// 日期校验器（dateString / refineDateWindow）已迁至 core/date-field.ts（2026-10-27）：
// 它们是字段级校验器，与端点定义无关，只是最早建在这个文件里。此处不再留代码，避免
// 两处都能加、最后分裂成两份（坑 94）。
