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

export type InferBody<E> =
  E extends { bodySchema: z.ZodType<infer T> } ? T : undefined;

export type InferResponse<E> =
  E extends { responseSchema: z.ZodType<infer T> } ? T : unknown;
