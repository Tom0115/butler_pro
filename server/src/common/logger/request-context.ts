import { AsyncLocalStorage } from 'node:async_hooks';

interface RequestContext {
  requestId: string;
}

/** 请求级上下文：requestId 经此贯穿同请求内的所有日志行（api.md 请求追踪） */
export const requestAls = new AsyncLocalStorage<RequestContext>();

export function getRequestId(): string | null {
  return requestAls.getStore()?.requestId ?? null;
}
