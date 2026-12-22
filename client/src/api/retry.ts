import { ERR } from '@butler/api-contracts';
import {
  API_ERROR_KINDS,
  TRANSPORT_ERROR_CODES,
  type ApiError,
} from './error';

export const UNAVAILABLE_RETRY_MAX_WAIT_MS = 1200;
export const UNAVAILABLE_RETRY_DEFAULT_WAIT_MS = 250;
export const READ_NETWORK_RETRY_WAIT_MS = 200;

export interface RetryState {
  readonly readOnly: boolean;
  readonly retriedUnavailable: boolean;
  readonly retriedNetwork: boolean;
}

export type RetryDecision =
  | { readonly retry: false }
  | { readonly retry: true; readonly waitMs: number; readonly cause: 'unavailable' | 'network' };

export function unavailableRetryWait(details: unknown, alreadyRetried: boolean): number | null {
  if (alreadyRetried) return null;
  const raw =
    details && typeof details === 'object'
      ? (details as { retryAfterMs?: unknown }).retryAfterMs
      : undefined;
  const suggested = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(suggested) || suggested <= 0) return UNAVAILABLE_RETRY_DEFAULT_WAIT_MS;
  return Math.min(suggested, UNAVAILABLE_RETRY_MAX_WAIT_MS);
}

export function decideRetry(error: ApiError, state: RetryState): RetryDecision {
  if (error.kind === API_ERROR_KINDS.BUSINESS && error.code === ERR.SYSTEM.UNAVAILABLE) {
    const waitMs = unavailableRetryWait(error.details, state.retriedUnavailable);
    if (waitMs != null) return { retry: true, waitMs, cause: 'unavailable' };
    return { retry: false };
  }
  if (
    state.readOnly &&
    !state.retriedNetwork &&
    error.kind === API_ERROR_KINDS.TRANSPORT &&
    error.code === TRANSPORT_ERROR_CODES.NETWORK
  ) {
    return { retry: true, waitMs: READ_NETWORK_RETRY_WAIT_MS, cause: 'network' };
  }
  return { retry: false };
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
