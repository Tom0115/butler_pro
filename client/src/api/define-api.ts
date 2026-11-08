import type { z } from 'zod';
import type { Endpoint, InferBody, InferResponse } from '@butler/api-contracts';
import { http, RequestError } from './client';
import { IDEMPOTENCY_HEADER } from './idempotency';
import { toastError } from './toast';
import type { FailurePresenter } from './failure';
import { validationFailure } from './zod-error';

/** 按契约生成"前端校验 → POST → 运行时解析"的类型化调用（各模块 api 文件共用唯一实现） */
export function defineApi<B extends z.ZodType | undefined, R extends z.ZodType | undefined>(
  endpoint: Endpoint<B, R>,
): (
  body?: InferBody<Endpoint<B, R>>,
  /**
   * 可选：幂等键与失败呈现。
   * - `idempotencyKey`（2026-10-21）：传入后服务端保证同一键只生效一次。
   * - `presentFailure`（2026-11-03）：本次请求的失败由调用方自己呈现（弹窗/内联），
   *   拦截器不再 toast。必须在请求前声明——toast 在响应到达那一 tick 就弹了，事后撤不回来。
   */
  opts?: { idempotencyKey?: string; presentFailure?: FailurePresenter },
) => Promise<InferResponse<Endpoint<B, R>>> {
  return async (body, opts) => {
    const parsed = parseBody(endpoint, body);
    const headers = opts?.idempotencyKey
      ? { [IDEMPOTENCY_HEADER]: opts.idempotencyKey }
      : undefined;
    const data = await http.post<never, unknown>(endpoint.path, parsed ?? {}, {
      headers,
      presentFailure: opts?.presentFailure,
    });
    return parseResponse<InferResponse<Endpoint<B, R>>>(endpoint, data);
  };
}

/**
 * 响应侧契约校验（2026-10-26 起 DEV 门控，对齐 backend.md 既有约定「dev 开、生产关」）：
 * dev 与 node 测试环境逐响应 parse——后端违约即暴露；生产构建由 vite 把
 * `import.meta.env.DEV` 静态替换为 false，跳过逐响应 parse 的开销，也防个别
 * DTO 过严的误判把线上本来可用的页面炸成通用异常（违约检测职责在 e2e 护栏族）。
 * node 测试环境无 import.meta.env 对象（`?.` 短路 → undefined !== false），
 * 视同开启——测试必须保留 parse 兜底。
 */
export function responseParseEnabled(): boolean {
  const env: { DEV?: boolean } | undefined = import.meta.env;
  return env?.DEV !== false;
}

/** 响应侧契约校验唯一入口（defineApi 与 authApi 共用）：门控开启且契约声明了 response 才 parse。
 * parse 失败抛原生 ZodError——形状不符是契约漂移，该响，不该被当成"用户输入有问题"。 */
export function parseResponse<R>(endpoint: { responseSchema?: z.ZodType }, data: unknown): R {
  if (!endpoint.responseSchema || !responseParseEnabled()) return data as R;
  return endpoint.responseSchema.parse(data) as R;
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
 * 入参校验不受 DEV 门控——失败是用户输入问题，永远要走人话 toast 通路。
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
