import { AsyncLocalStorage } from 'node:async_hooks';

interface RequestContext {
  requestId: string;
  // 请求截止时刻（epoch ms），由 request-deadline 中间件写入：DB 层要靠它把「本请求还剩多少时间」下推给 PG，
  // 而不是只让应用侧超时（否则一边 45s 就放弃、另一边 PG 仍按固定 30s 跑，两个时钟不同源）
  deadlineAt?: number;
}

// 请求级上下文：requestId 经此贯穿同请求内的所有日志行（api.md 请求追踪）
export const requestAls = new AsyncLocalStorage<RequestContext>();

export function getRequestId(): string | null {
  return requestAls.getStore()?.requestId ?? null;
}
