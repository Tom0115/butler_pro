import type { z } from 'zod';
import { http, RequestError } from './client';
import { parseResponse } from './define-api';
import { validationFailure } from './zod-error';
import {
  authContracts,
  type ChangePasswordDto,
  type LoginRequest,
  type LoginResult,
  type UserInfoDto,
} from '@butler/api-contracts';

/**
 * auth 接口（契约类型自动流转；错误由登录页 / 改密页自己展示，不走默认弹点）。
 *
 * 入参校验失败转 RequestError 而非裸 ZodError（2026-10-26，与 define-api 同款处理）：
 * 裸 ZodError 一旦漏出调用方就只剩一句通用异常提示，且登录页要靠
 * `e instanceof RequestError` 取内联红字。这里**不 toast**——两个调用方各弹各的
 * （登录页内联、改密页 toastError），在 api 层再弹一次就是双弹。
 *
 * 响应侧 parse 走 define-api 的 `parseResponse`（DEV 门控唯一入口，2026-10-26 收口）。
 */
export const authApi = {
  async login(dto: LoginRequest): Promise<LoginResult> {
    const { bodySchema, path } = authContracts.login;
    const body = parseAuthBody(bodySchema, dto);
    const data = await http.post<never, unknown>(path, body);
    return parseResponse<LoginResult>(authContracts.login, data);
  },
  async me(): Promise<UserInfoDto> {
    const data = await http.post<never, unknown>(authContracts.me.path);
    return parseResponse<UserInfoDto>(authContracts.me, data);
  },
  async changePassword(dto: ChangePasswordDto): Promise<{ success: true; token: string; user: UserInfoDto }> {
    const { bodySchema, path } = authContracts.changePassword;
    const body = parseAuthBody(bodySchema, dto);
    const data = await http.post<never, unknown>(path, body);
    return parseResponse<{ success: true; token: string; user: UserInfoDto }>(
      authContracts.changePassword,
      data,
    );
  },
};

function parseAuthBody(schema: z.ZodType | undefined, body: unknown): unknown {
  if (!schema) return body;
  const result = schema.safeParse(body);
  if (result.success) return result.data;
  const failure = validationFailure(result.error);
  throw new RequestError(failure.code, failure.message, failure.details);
}
