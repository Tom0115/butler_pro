import { ERR, type FieldError } from '@butler/api-contracts';

export const API_ERROR_KINDS = {
  BUSINESS: 'business',
  TRANSPORT: 'transport',
  CONTRACT: 'contract',
  CANCELED: 'canceled',
} as const;

export type ApiErrorKind = (typeof API_ERROR_KINDS)[keyof typeof API_ERROR_KINDS];

export const TRANSPORT_ERROR_CODES = {
  TIMEOUT: 'API_TIMEOUT',
  NETWORK: 'API_NETWORK',
  HTTP: 'API_HTTP',
  UNKNOWN: 'API_UNKNOWN',
  CANCELED: 'API_CANCELED',
} as const;

export const CONTRACT_ERROR_CODES = {
  RESPONSE: 'API_RESPONSE_CONTRACT_MISMATCH',
  ENVELOPE: 'API_RESPONSE_ENVELOPE_INVALID',
} as const;

export const TRANSPORT_ERROR_MESSAGES = {
  TIMEOUT: '请求超时，请重试',
  NETWORK: '网络异常，请检查网络后重试',
  UNKNOWN: '请求失败，请稍后重试',
  FORBIDDEN: '没有权限执行此操作',
  SERVER: '系统繁忙，请稍后重试',
  UNAUTHORIZED: '登录已过期，请重新登录',
} as const;

export interface ProtocolEnvelope {
  code: string;
  message: string;
  data: unknown;
  details?: unknown;
}

export function parseEnvelope(raw: unknown): ProtocolEnvelope | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  if (typeof record.code !== 'string' || typeof record.message !== 'string') return null;
  if (!('data' in record)) return null;
  return {
    code: record.code,
    message: record.message,
    data: record.data,
    details: record.details,
  };
}

export class ApiError extends Error {
  readonly kind: ApiErrorKind;
  readonly code: string;
  readonly details?: unknown;
  readonly status?: number;
  handled = false;

  constructor(
    kind: ApiErrorKind,
    code: string,
    message: string,
    details?: unknown,
    status?: number,
  ) {
    super(message);
    this.name = 'ApiError';
    this.kind = kind;
    this.code = code;
    this.details = details;
    this.status = status;
  }

  get fieldErrors(): FieldError[] {
    if (!Array.isArray(this.details)) return [];
    return this.details.flatMap((item) => {
      if (!item || typeof item !== 'object') return [];
      const record = item as Record<string, unknown>;
      if (typeof record.field !== 'string' || typeof record.message !== 'string') return [];
      return [{ field: record.field, message: record.message }];
    });
  }
}

export function businessError(
  code: string,
  message: string,
  details?: unknown,
  status?: number,
): ApiError {
  return new ApiError(API_ERROR_KINDS.BUSINESS, code, message, details, status);
}

export function transportError(code: string, message: string, status?: number): ApiError {
  return new ApiError(API_ERROR_KINDS.TRANSPORT, code, message, undefined, status);
}

export function contractError(code: string, message: string, details?: unknown): ApiError {
  return new ApiError(API_ERROR_KINDS.CONTRACT, code, message, details);
}

export function canceledError(): ApiError {
  return new ApiError(
    API_ERROR_KINDS.CANCELED,
    TRANSPORT_ERROR_CODES.CANCELED,
    '请求已取消',
  );
}

export function isApiError(value: unknown): value is ApiError {
  return value instanceof ApiError;
}

export function isUnauthorizedError(error: ApiError): boolean {
  return error.status === 401 || error.code === ERR.AUTH.UNAUTHORIZED;
}

export function isCanceledError(error: ApiError): boolean {
  return error.kind === API_ERROR_KINDS.CANCELED;
}

export function httpStatusFailure(status: number): ApiError {
  if (status === 401) {
    return transportError(
      TRANSPORT_ERROR_CODES.HTTP,
      TRANSPORT_ERROR_MESSAGES.UNAUTHORIZED,
      status,
    );
  }
  if (status === 403) {
    return transportError(
      TRANSPORT_ERROR_CODES.HTTP,
      TRANSPORT_ERROR_MESSAGES.FORBIDDEN,
      status,
    );
  }
  if (status >= 500) {
    return transportError(TRANSPORT_ERROR_CODES.HTTP, TRANSPORT_ERROR_MESSAGES.SERVER, status);
  }
  return transportError(TRANSPORT_ERROR_CODES.HTTP, TRANSPORT_ERROR_MESSAGES.UNKNOWN, status);
}
