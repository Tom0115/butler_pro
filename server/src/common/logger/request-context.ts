import { AsyncLocalStorage } from 'node:async_hooks';

interface RequestContext {
  requestId: string;


  deadlineAt?: number;
}


export const requestAls = new AsyncLocalStorage<RequestContext>();

export function getRequestId(): string | null {
  return requestAls.getStore()?.requestId ?? null;
}
