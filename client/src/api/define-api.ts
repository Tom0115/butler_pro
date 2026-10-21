import type { z } from 'zod';
import type { Endpoint, InferBody, InferResponse } from '@butler/api-contracts';
import { http } from './client';
import { IDEMPOTENCY_HEADER } from './idempotency';

/** 按契约生成"前端校验 → POST → 运行时解析"的类型化调用（各模块 api 文件共用唯一实现） */
export function defineApi<B extends z.ZodType | undefined, R extends z.ZodType | undefined>(
  endpoint: Endpoint<B, R>,
): (
  body?: InferBody<Endpoint<B, R>>,
  /** 可选：幂等键（2026-10-21 审计加固）。传入后服务端保证同一键只生效一次。 */
  opts?: { idempotencyKey?: string },
) => Promise<InferResponse<Endpoint<B, R>>> {
  return async (body, opts) => {
    const parsed = endpoint.bodySchema ? endpoint.bodySchema.parse(body) : undefined;
    const headers = opts?.idempotencyKey
      ? { [IDEMPOTENCY_HEADER]: opts.idempotencyKey }
      : undefined;
    const data = await http.post<never, unknown>(endpoint.path, parsed ?? {}, { headers });
    return (endpoint.responseSchema?.parse(data) ?? data) as InferResponse<Endpoint<B, R>>;
  };
}
