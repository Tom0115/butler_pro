import type { z } from 'zod';
import type { Endpoint, InferBody, InferResponse } from '@butler/api-contracts';
import { http } from './client';

/** 按契约生成"前端校验 → POST → 运行时解析"的类型化调用（各模块 api 文件共用唯一实现） */
export function defineApi<B extends z.ZodType | undefined, R extends z.ZodType | undefined>(
  endpoint: Endpoint<B, R>,
): (body?: InferBody<Endpoint<B, R>>) => Promise<InferResponse<Endpoint<B, R>>> {
  return async (body) => {
    const parsed = endpoint.bodySchema ? endpoint.bodySchema.parse(body) : undefined;
    const data = await http.post<never, unknown>(endpoint.path, parsed ?? {});
    return (endpoint.responseSchema?.parse(data) ?? data) as InferResponse<Endpoint<B, R>>;
  };
}
