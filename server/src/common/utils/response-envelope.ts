import type { ApiResponse } from '@butler/api-contracts';

export function responseEnvelope(
  code: string,
  message: string,
  data: unknown,
  details?: unknown,
): ApiResponse<unknown> {
  return {
    code,
    message,
    data: data ?? null,
    ...(details !== undefined
      ? { details: details as ApiResponse<unknown>['details'] }
      : {}),
  };
}
