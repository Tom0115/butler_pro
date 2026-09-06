import { z } from 'zod';

// ---------------------------------------------------------------------------
// 公共分页 schema（page/pageSize → { list, total }）——放独立文件避免与 index 循环依赖
// ---------------------------------------------------------------------------

/** @deprecated 改用 `Page.schema.query`。分页入参：page/pageSize（coerce + default 1/20） */
export const PageQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

/** @deprecated 改用 `Page.Query`（分页查询参数解析类型） */
export type PageQuery = z.infer<typeof PageQuerySchema>;

/** @deprecated 改用 `Page.schema.result`。分页结果包装工厂：传入 item schema → { list, total } */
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

/** @deprecated 改用 `BizDate.date`。业务日期字段：'YYYY-MM-DD'（输入输出同形，见 9.3 时间序列化约定） */
export const dateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '日期格式须为 YYYY-MM-DD');

// ---------------------------------------------------------------------------
// 域命名空间入口（2026-09-06 按域收拢）：Page.* / BizDate.* 为统一导入面，
// 上方旧具名导出保留为 @deprecated 过渡别名（同一实现），消费方迁移完成后移除。
// 注意：命名空间对象必须置于全部被引用绑定之后（对象字面量取值受 TDZ 约束）。
// ---------------------------------------------------------------------------

export const Page = {
  schema: {
    /** 分页入参：page/pageSize（coerce + default 1/20） */
    query: PageQuerySchema,
    /** 分页结果包装工厂：Page.schema.result(itemSchema) → { list, total } */
    result: PageResultSchema,
  },
} as const;

// eslint-disable-next-line @typescript-eslint/no-namespace -- const + namespace 声明合并：把域类型挂到 Page 上（Page.Query），非旧式内联命名空间
export namespace Page {
  /** 分页查询参数解析类型（别名 PageQuery） */
  export type Query = PageQuery;
}

export const BizDate = {
  /** 业务日期字段：'YYYY-MM-DD'（输入输出同形；datetime 由后端输出格式化串，前端不解析） */
  date: dateString,
} as const;
