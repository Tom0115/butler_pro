// 「系统繁忙」自动重试一次（2026-11-03）
//
// 什么时候会出现：DB 连接池被长尾请求占满，请求在客户端队列里等到 connectionTimeoutMillis（默认 2s）才失败，
// 服务端回 SYSTEM_UNAVAILABLE + details.retryAfterMs（见 server http-exception.filter.ts）。
//
// 为什么敢自动重试：这类失败**发生在业务开始之前**——一条 SQL 都没发出去，占位行没写、自动编码没取、
// 库存没动，所以重试不会造成重复副作用；而且幂等键还在同一个 config 上，服务端看到的是同一次提交。
// 与之相对，SYSTEM_REQUEST_TIMEOUT（预算耗尽）可能已经写了半截，不能自动重试。
//
// 为什么只等一小会儿：服务端建议 5s，但让用户对着 spinner 等 5s 不如快速放弃并说清楚。
// 只等一次、只重试一次——连续两次都拿不到连接说明是容量问题，重试只会加剧排队。

declare module 'axios' {
  interface AxiosRequestConfig {
    /** 内部标记：「系统繁忙」已经自动重试过一次（避免重试风暴） */
    unavailableRetried?: boolean;
  }
}

/** 自动重试前的最长等待（比服务端建议的 5s 短，避免把失败藏起来） */
export const UNAVAILABLE_RETRY_MAX_WAIT_MS = 1_200;

/** 服务端没给 retryAfterMs 时的等待：给池一次释放连接的机会，又不至于让用户察觉 */
const DEFAULT_RETRY_WAIT_MS = 250;

/**
 * 算出这次「系统繁忙」要不要自动重试、等多久。
 *
 * @param details 服务端响应里的 details（可能没有 retryAfterMs，也可能不是数字）
 * @param alreadyRetried 同一份 config 是否已经重试过一次
 * @returns 等待毫秒数；`null` 表示不再重试（已经试过，或压根不该重试）
 */
export function unavailableRetryWait(details: unknown, alreadyRetried: boolean): number | null {
  if (alreadyRetried) return null;
  const raw = (details as { retryAfterMs?: unknown } | null | undefined)?.retryAfterMs;
  const suggested = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(suggested) || suggested <= 0) return DEFAULT_RETRY_WAIT_MS;
  return Math.min(suggested, UNAVAILABLE_RETRY_MAX_WAIT_MS);
}

/** 等一会儿（不引第三方依赖的 sleep） */
export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
