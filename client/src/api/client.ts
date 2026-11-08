import axios from 'axios';
import { ERR, type ApiResponse } from '@butler/api-contracts';
import { useAuthStore } from '@/store/auth';
import { toastError } from './toast';
import { notifyFailure } from './failure';
import { sleep, unavailableRetryWait } from './retry';
import { IDEMPOTENCY_HEADER } from './idempotency';

/**
 * 类型化请求实例（frontend.md 请求封装：token 注入 / 唯一弹点 / 401 跳登录）
 *
 * 超时必须比服务端的请求超时（REQUEST_TIMEOUT_MS = 45s）更长：服务端 45s 一定会给出结论（408 或正常响应），
 * 客户端更早放弃只会让用户看到「超时」而服务端其实还在处理——此时重试会撞上幂等占位（in-flight），
 * 出现「超时 → 重试 → 提示正在处理中」的连锁误解（2026-11-03 审查；此前是 30s）
 */
export const http = axios.create({
  baseURL: '/api',
  timeout: 60000,
  headers: { 'Content-Type': 'application/json' },
});

/**
 * 带幂等键的请求配置（2026-10-21 审计加固）。
 * 调用方在"提交意图"开始时用 `newSubmitIntent('<表单名>')` 拿键，本次提交的所有重试沿用同一个。传了作用域名时键会落 sessionStorage（2026-11-03），刷新/误关页签后仍是同一次意图。
 * 服务端据此保证「同一次请求只生效一次」——重复请求回放首次响应。
 */
export function withIdempotency(key: string) {
  return { headers: { [IDEMPOTENCY_HEADER]: key } };
}

/** 请求错误：拦截器解析后的结构化错误 */
export class RequestError extends Error {
  /**
   * 「拦截器已经处理过这次失败」的标记：业务错弹过 toast、401 已清态跳登录。
   * 全局兜底（utils/global-errors.ts）据此跳过，避免同一次请求弹两遍
   * （frontend.md「唯一弹点」的延伸——唯一弹点也包括"别在别处再弹"）。
   */
  readonly handled = true;

  constructor(
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
  }
}

// 请求拦截：统一注入 Bearer token
http.interceptors.request.use((config) => {
  const { token } = useAuthStore();
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

function handle401() {
  useAuthStore().clear();
  if (window.location.pathname !== '/login') {
    window.location.assign('/login');
  }
}

// 响应拦截：按 backend.md 协议解析（401 → 清登录态跳登录；失败 → 交 notifyFailure 的单一出口；成功 → 返回 data）
http.interceptors.response.use(
  (res) => {
    const body = res.data as ApiResponse<unknown>;
    if (body && typeof body === 'object' && 'code' in body) {
      if (body.code !== ERR.OK) {
        const err = new RequestError(body.code, body.message, body.details);
        if (body.code === ERR.AUTH.UNAUTHORIZED) {
          handle401();
        } else if (body.code === ERR.SYSTEM.UNAVAILABLE) {
          // 连接池排队超时：业务一条 SQL 都没发出去，重试是安全的（详见 retry.ts 头注释）。
          // 只重试一次，且等待不超过 1.2s——连续两次都拿不到连接是容量问题，重试只会加剧排队。
          const waitMs = unavailableRetryWait(body.details, res.config.unavailableRetried === true);
          if (waitMs != null) {
            res.config.unavailableRetried = true;
            return sleep(waitMs).then(() => http.request(res.config) as Promise<never>);
          }
          notifyFailure(res.config, err, toastError);
        } else {
          // 唯一弹点：调用方在请求前声明了 presentFailure 就由它呈现（弹窗/内联），否则 toast
          notifyFailure(res.config, err, toastError);
        }
        return Promise.reject(err);
      }
      return body.data as never;
    }
    return res.data as never;
  },
  (err) => {
    const body = err?.response?.data as ApiResponse<unknown> | undefined;
    if (body?.code) {
      // details 与 200 业务错分支同形（2026-11-03）：401/403/408/500 也会带定位字段，丢了它调用方就没法按原因分支
      const failure = new RequestError(body.code, body.message, body.details);
      if (body.code === ERR.AUTH.UNAUTHORIZED) handle401();
      else notifyFailure(err.config, failure, toastError);
      return Promise.reject(failure);
    }
    if (err?.code === 'ECONNABORTED') {
      const failure = new RequestError(ERR.SYSTEM.ERROR, '请求超时，请重试');
      notifyFailure(err.config, failure, toastError);
      return Promise.reject(failure);
    }
    const failure = new RequestError(ERR.SYSTEM.ERROR, '网络异常，请检查网络后重试');
    notifyFailure(err?.config, failure, toastError);
    return Promise.reject(failure);
  },
);
