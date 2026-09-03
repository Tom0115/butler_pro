import { z } from 'zod';

// ---------------------------------------------------------------------------
// 公共分页 schema（page/pageSize → { list, total }）——放独立文件避免与 index 循环依赖
// ---------------------------------------------------------------------------

export const PageQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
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

// 从 Endpoint 推导入参/出参（bodySchema/responseSchema 为可选属性，需先 Exclude undefined）
export type InferBody<E> = E extends { bodySchema?: infer B }
  ? Exclude<B, undefined> extends z.ZodType<infer T>
    ? T
    : undefined
  : undefined;

export type InferResponse<E> = E extends { responseSchema?: infer R }
  ? Exclude<R, undefined> extends z.ZodType<infer T>
    ? T
    : unknown
  : unknown;

export const dateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '日期格式须为 YYYY-MM-DD');
