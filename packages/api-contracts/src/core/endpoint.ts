import type { z } from 'zod';

export interface Endpoint<
  M extends 'GET' | 'POST' = 'GET' | 'POST',
  B extends z.ZodType | undefined = undefined,
  R extends z.ZodType | undefined = undefined,
> {
  method: M;
  path: `/${string}`;
  bodySchema?: B;
  responseSchema?: R;
}

export function defineEndpoint<
  M extends 'GET' | 'POST',
  B extends z.ZodType | undefined = undefined,
  R extends z.ZodType | undefined = undefined,
>(method: M, path: `/${string}`, cfg: { body?: B; response?: R }): Endpoint<M, B, R> {
  return { method, path, bodySchema: cfg.body, responseSchema: cfg.response };
}

export type InferBody<E> = E extends { bodySchema?: infer B }
  ? [Exclude<B, undefined>] extends [never]
    ? undefined
    : Exclude<B, undefined> extends z.ZodType<unknown, infer I>
      ? I
      : undefined
  : undefined;

export type InferResponse<E> = E extends { responseSchema?: infer R }
  ? Exclude<R, undefined> extends z.ZodType<infer T>
    ? T
    : unknown
  : unknown;
