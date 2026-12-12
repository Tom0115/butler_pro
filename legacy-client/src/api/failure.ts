import type { RequestError } from './client';

/**
 * 失败呈现的可插拔单点（2026-11-03）。
 *
 * 问题：toast 是在 axios 拦截器里、响应一到就弹的，业务 catch 之后才轮到执行——
 * 等业务代码知道「这个错我要弹窗」时，toast 已经弹出去了。所以「要不要 toast」
 * 必须在**请求发出前**声明，事后再撤销是不可能的。
 *
 * 形状：调用方在请求配置里带一个 `presentFailure`；拦截器先把错误交给它，
 * 返回 true（已呈现，比如弹了个警告框）= 拦截器不再 toast；返回 false = 交回兜底。
 *
 * 不变式（frontend.md「唯一弹点」）：
 *   1. 一次失败只出现一次提示——不允许 toast 与弹窗并存；
 *   2. 不允许静默失败——presenter 返回 false 或自己抛错，仍然 toast；
 *   3. 401 不走这里（清登录态 + 跳登录，本来就没有提示）。
 */

/** 调用方自管的失败呈现：返回 true = 已经呈现；false / 抛错 = 交回拦截器 toast */
export type FailurePresenter = (err: RequestError) => boolean;

/**
 * 请求配置上的私有字段（不上线缆）。axios 会把它原样带回 `res.config` / `err.config`，
 * 拦截器据此找到「这次请求的失败该由谁呈现」。
 */
declare module 'axios' {
  interface AxiosRequestConfig {
    /** 本次请求的失败由调用方自己呈现（见 FailurePresenter）；响应侧从 res.config / err.config 读回 */
    presentFailure?: FailurePresenter;
  }
}

/** notifyFailure 只要求这一个字段，便于单测传入普通对象 */
export interface FailureAwareConfig {
  presentFailure?: FailurePresenter;
}

/** 失败提示的唯一出口：先问调用方，没人接才 toast */
export function notifyFailure(
  config: FailureAwareConfig | undefined,
  err: RequestError,
  toast: (message: string) => void,
): void {
  const presenter = config?.presentFailure;
  if (presenter) {
    try {
      if (presenter(err)) return;
    } catch (e) {
      // 呈现逻辑自己炸了也必须让用户看到点什么：降级成 toast，并留一条可归因的日志
      console.error('[api] 自定义失败呈现抛错，已回落到 toast', e);
    }
  }
  toast(err.message);
}
