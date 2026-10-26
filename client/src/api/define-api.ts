import type { z } from 'zod';
import type { Endpoint, InferBody, InferResponse } from '@butler/api-contracts';
import { http, RequestError } from './client';
import { IDEMPOTENCY_HEADER } from './idempotency';
import { toastError } from './toast';
import { validationFailure } from './zod-error';

/** 按契约生成"前端校验 → POST → 运行时解析"的类型化调用（各模块 api 文件共用唯一实现） */
export function defineApi<B extends z.ZodType | undefined, R extends z.ZodType | undefined>(
  endpoint: Endpoint<B, R>,
): (
  body?: InferBody<Endpoint<B, R>>,
  /** 可选：幂等键（2026-10-21 审计加固）。传入后服务端保证同一键只生效一次。 */
  opts?: { idempotencyKey?: string },
) => Promise<InferResponse<Endpoint<B, R>>> {
  return async (body, opts) => {
    const parsed = parseBody(endpoint, body);
    const headers = opts?.idempotencyKey
      ? { [IDEMPOTENCY_HEADER]: opts.idempotencyKey }
      : undefined;
    const data = await http.post<never, unknown>(endpoint.path, parsed ?? {}, { headers });
    return (endpoint.responseSchema?.parse(data) ?? data) as InferResponse<Endpoint<B, R>>;
  };
}

/**
 * 入参校验（2026-10-26）：**必须先过这一层，前端才不会看到 zod 的英文原文**。
 *
 * 此前直接 `bodySchema.parse()` 抛裸 ZodError——它不经过 client.ts 的响应拦截器，
 * 也就绕过了"唯一弹点"：全仓无 ZodError 捕获，最终落进 main.ts 的
 * unhandledrejection → global-errors 只弹一句"页面出现异常"，真实原因只在 console。
 * 品牌页搜索框无 maxlength，输超 100 字即可复现。
 *
 * 现在：（1）就地 toast 一句人话——弹点必须在 api 层，否则 RequestError.handled
 * 会让全局兜底跳过，界面变成静默失败；（2）抛 RequestError（handled 天然为 true，
 * 全局兜底据此跳过，不双弹），code/message/details 与服务端 VALIDATION_FAILED
 * 完全同形，字段级消费方不必区分错误来源（helper 见 zod-error.ts）。
 *
 * 响应侧 `responseSchema.parse` 保持抛原生 ZodError——响应形状不符是契约漂移，
 * 该响，不该被当成"用户输入有问题"。
 */
function parseBody<B extends z.ZodType | undefined, R extends z.ZodType | undefined>(
  endpoint: Endpoint<B, R>,
  body: unknown,
): unknown {
  if (!endpoint.bodySchema) return undefined;
  const result = endpoint.bodySchema.safeParse(body);
  if (result.success) return result.data;
  const failure = validationFailure(result.error);
  toastError(failure.message);
  throw new RequestError(failure.code, failure.message, failure.details);
}
