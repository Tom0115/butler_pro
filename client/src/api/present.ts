import { API_ERROR_KINDS, isApiError, isUnauthorizedError, type ApiError } from './error';
import { toastError } from './toast';

export type FailurePresenter = (error: ApiError) => boolean;

export function presentError(error: ApiError, presenter?: FailurePresenter): void {
  if (error.handled) return;
  if (error.kind === API_ERROR_KINDS.CANCELED || isUnauthorizedError(error)) {
    error.handled = true;
    return;
  }
  if (presenter) {
    try {
      if (presenter(error)) {
        error.handled = true;
        return;
      }
    } catch (cause) {
      console.error('[api] presentFailure failed, falling back to toast', cause);
    }
  }
  toastError(error.message);
  error.handled = true;
}

export function isHandledApiError(value: unknown): boolean {
  return isApiError(value) && value.handled;
}
