import axios from 'axios';
import { ERR, type ApiResponse } from '@butler/api-contracts';
import { getAuthSnapshot, useAuthStore } from '../store/auth';
import { toastError } from './message-bridge';

/** 类型化请求实例（9.4 请求封装：token 注入 / 唯一弹点 / 401 跳登录） */
export const http = axios.create({
  baseURL: '/api',
  timeout: 30000,
  headers: { 'Content-Type': 'application/json' },
});

/** 请求错误：拦截器解析后的结构化错误 */
export class RequestError extends Error {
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
  const { token } = getAuthSnapshot();
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

function handle401() {
  useAuthStore.getState().clear();
  if (window.location.pathname !== '/login') {
    window.location.assign('/login');
  }
}

// 响应拦截：按 9.3 协议解析（401 → 清登录态跳登录；业务错误 → 默认 toast；成功 → 返回 data）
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
      return Promise.reject(new RequestError(body.code, body.message));
    }
    if (err?.code === 'ECONNABORTED') {
      toastError('请求超时，请重试');
      return Promise.reject(new RequestError('SYSTEM_ERROR', '请求超时，请重试'));
    }
    toastError('网络异常，请检查网络后重试');
    return Promise.reject(
      new RequestError('SYSTEM_ERROR', '网络异常，请检查网络后重试'),
    );
  },
);
