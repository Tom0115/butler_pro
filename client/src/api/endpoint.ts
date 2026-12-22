import type { z } from 'zod';
import {
  ERR,
  validationSummary,
  type Endpoint,
  type InferBody,
  type InferResponse,
} from '@butler/api-contracts';
import { CONTRACT_ERROR_CODES, contractError } from './error';
import { presentError, type FailurePresenter } from './present';
import { requestPost } from './transport';

export interface RequestOptions {
  presentFailure?: FailurePresenter;
  signal?: AbortSignal;
}

export interface EndpointCallerConfig {
  readOnly?: boolean;
}

type PostEndpoint = Endpoint<'POST', z.ZodType | undefined, z.ZodType | undefined>;

export type EndpointCaller<E extends PostEndpoint> = (
  ...args: InferBody<E> extends undefined
    ? [options?: RequestOptions]
    : [body: InferBody<E>, options?: RequestOptions]
) => Promise<InferResponse<E>>;

export function responseParseEnabled(): boolean {
  const env = import.meta.env as { DEV?: boolean } | undefined;
  return env?.DEV !== false;
}

export function parseResponse<R>(
  endpoint: { responseSchema?: z.ZodType },
  data: unknown,
  options?: RequestOptions,
): R {
  if (!endpoint.responseSchema || !responseParseEnabled()) return data as R;
  const result = endpoint.responseSchema.safeParse(data);
  if (result.success) return result.data as R;
  const failure = contractError(
    CONTRACT_ERROR_CODES.RESPONSE,
    '接口返回数据格式异常',
    result.error.issues,
  );
  presentError(failure, options?.presentFailure);
  throw failure;
}

function parseRequestBody(
  schema: z.ZodType | undefined,
  body: unknown,
  options?: RequestOptions,
): unknown {
  if (!schema) return undefined;
  const result = schema.safeParse(body);
  if (result.success) return result.data;
  const { message, details } = validationSummary(result.error);
  const failure = contractError(ERR.VALIDATION.FAILED, message, details);
  presentError(failure, options?.presentFailure);
  throw failure;
}

export function defineEndpointCaller<
  B extends z.ZodType | undefined,
  R extends z.ZodType | undefined,
>(
  endpoint: Endpoint<'POST', B, R>,
  config: EndpointCallerConfig = {},
): EndpointCaller<Endpoint<'POST', B, R>> {
  const caller = async (first?: unknown, second?: unknown): Promise<unknown> => {
    const hasBody = endpoint.bodySchema !== undefined;
    const body = hasBody ? first : undefined;
    const options = (hasBody ? second : first) as RequestOptions | undefined;
    const parsedBody = parseRequestBody(endpoint.bodySchema, body, options);
    const data = await requestPost(endpoint.path, parsedBody, {
      readOnly: config.readOnly === true,
      signal: options?.signal,
      presentFailure: options?.presentFailure,
    });
    return parseResponse(endpoint, data, options);
  };
  return caller as EndpointCaller<Endpoint<'POST', B, R>>;
}
