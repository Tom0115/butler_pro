import type { z } from 'zod';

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

// 从 Endpoint 推导入参/出参（bodySchema/responseSchema 为可选属性，先 Exclude undefined）；入参用 z.input——带 .default() 的字段在 input 里才可选（此前推 output，被 e2e 契约化 typecheck 的必填性假阳性暴露），出参用 z.output（parse 后是归一态）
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
