import axios from 'axios';
import { ERR, type ApiResponse } from '@butler/api-contracts';
import { useAuthStore } from '@/store/auth';
import { toastError } from './toast';
import { IDEMPOTENCY_HEADER } from './idempotency';

/** 类型化请求实例（frontend.md 请求封装：token 注入 / 唯一弹点 / 401 跳登录） */
export const http = axios.create({
  baseURL: '/api',
  timeout: 30000,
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

// 响应拦截：按 api.md 协议解析（401 → 清登录态跳登录；业务错误 → 默认 toast；成功 → 返回 data）
http.interceptors.response.use(
  (res) => {
    const body = res.data as ApiResponse<unknown>;
    if (body && typeof body === 'object' && 'code' in body) {
      if (body.code !== ERR.OK) {
        const err = new RequestError(body.code, body.message, body.details);
        if (body.code === ERR.AUTH.UNAUTHORIZED) {
          handle401();
        } else {
          toastError(body.message); // 唯一弹点：业务代码 catch 内不重复弹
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
      if (body.code === ERR.AUTH.UNAUTHORIZED) handle401();
      else toastError(body.message);
      // details 与 200 业务错分支同形（2026-11-03）：401/403/408/500 也会带定位字段，丢了它调用方就没法按原因分支
      return Promise.reject(new RequestError(body.code, body.message, body.details));
    }
    if (err?.code === 'ECONNABORTED') {
      toastError('请求超时，请重试');
      return Promise.reject(new RequestError(ERR.SYSTEM.ERROR, '请求超时，请重试'));
    }
    toastError('网络异常，请检查网络后重试');
    return Promise.reject(
      new RequestError(ERR.SYSTEM.ERROR, '网络异常，请检查网络后重试'),
    );
  },
);
