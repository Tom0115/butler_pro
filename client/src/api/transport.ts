import axios, { type AxiosError } from 'axios';
import { ERR } from '@butler/api-contracts';
import {
  CONTRACT_ERROR_CODES,
  TRANSPORT_ERROR_CODES,
  TRANSPORT_ERROR_MESSAGES,
  businessError,
  canceledError,
  contractError,
  httpStatusFailure,
  isApiError,
  isUnauthorizedError,
  parseEnvelope,
  transportError,
  type ApiError,
} from './error';
import { presentError, type FailurePresenter } from './present';
import { decideRetry, sleep } from './retry';
import { getSessionToken, notifyUnauthorized } from './session';

export const REQUEST_TIMEOUT_MS = 60_000;

export const http = axios.create({
  baseURL: '/api',
  timeout: REQUEST_TIMEOUT_MS,
  headers: { 'Content-Type': 'application/json' },
});

export interface TransportOptions {
  readonly readOnly: boolean;
  readonly signal?: AbortSignal;
  readonly presentFailure?: FailurePresenter;
}

function normalizeAxiosFailure(cause: unknown, signal?: AbortSignal): ApiError {
  if (!axios.isAxiosError(cause)) {
    return transportError(TRANSPORT_ERROR_CODES.UNKNOWN, TRANSPORT_ERROR_MESSAGES.UNKNOWN);
  }
  const error = cause as AxiosError<unknown>;
  if (signal?.aborted || error.code === 'ERR_CANCELED') return canceledError();
  if (error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT') {
    return transportError(TRANSPORT_ERROR_CODES.TIMEOUT, TRANSPORT_ERROR_MESSAGES.TIMEOUT);
  }
  const status = error.response?.status;
  const envelope = parseEnvelope(error.response?.data);
  if (envelope && envelope.code !== ERR.OK) {
    return businessError(envelope.code, envelope.message, envelope.details, status);
  }
  if (status != null) return httpStatusFailure(status);
  return transportError(TRANSPORT_ERROR_CODES.NETWORK, TRANSPORT_ERROR_MESSAGES.NETWORK);
}

export async function requestPost(
  path: string,
  body: unknown,
  options: TransportOptions,
): Promise<unknown> {
  let retriedUnavailable = false;
  let retriedNetwork = false;

  for (;;) {
    if (options.signal?.aborted) {
      const canceled = canceledError();
      canceled.handled = true;
      throw canceled;
    }

    let error: ApiError;

    try {
      const token = getSessionToken();
      const headers: Record<string, string> = {};
      if (token) headers.Authorization = `Bearer ${token}`;
      const response = await http.post<unknown>(path, body ?? {}, {
        signal: options.signal,
        headers,
      });
      const envelope = parseEnvelope(response.data);
      if (!envelope) {
        throw contractError(CONTRACT_ERROR_CODES.ENVELOPE, '接口返回格式异常');
      }
      if (envelope.code === ERR.OK) return envelope.data;
      error = businessError(envelope.code, envelope.message, envelope.details, response.status);
    } catch (cause) {
      error = isApiError(cause) ? cause : normalizeAxiosFailure(cause, options.signal);
    }

    if (isUnauthorizedError(error)) {
      error.handled = true;
      try {
        notifyUnauthorized();
      } catch (cause) {
        console.error('[api] unauthorized handler failed', cause);
      }
      throw error;
    }

    const decision = decideRetry(error, {
      readOnly: options.readOnly,
      retriedUnavailable,
      retriedNetwork,
    });
    if (decision.retry) {
      if (decision.cause === 'unavailable') retriedUnavailable = true;
      else retriedNetwork = true;
      await sleep(decision.waitMs);
      continue;
    }

    presentError(error, options.presentFailure);
    throw error;
  }
}
