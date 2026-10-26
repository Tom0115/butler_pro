import type { z } from 'zod';
import { http, RequestError } from './client';
import { validationFailure } from './zod-error';
import {
  authContracts,
  type ChangePasswordDto,
  type LoginDto,
  type LoginResult,
  type UserInfo,
} from '@butler/api-contracts';

/**
 * auth 接口（契约类型自动流转；错误由登录页 / 改密页自己展示，不走默认弹点）。
 *
 * 入参校验失败转 RequestError 而非裸 ZodError（2026-10-26，与 define-api 同款处理）：
 * 裸 ZodError 一旦漏出调用方就只剩一句通用异常提示，且登录页要靠
 * `e instanceof RequestError` 取内联红字。这里**不 toast**——两个调用方各弹各的
 * （登录页内联、改密页 toastError），在 api 层再弹一次就是双弹。
 */
export const authApi = {
  async login(dto: LoginDto): Promise<LoginResult> {
    const { bodySchema, path, responseSchema } = authContracts.login;
    const body = parseAuthBody(bodySchema, dto);
    const data = await http.post<never, unknown>(path, body);
    return responseSchema!.parse(data) as LoginResult;
  },
  async me(): Promise<UserInfo> {
    const { path, responseSchema } = authContracts.me;
    const data = await http.post<never, unknown>(path);
    return responseSchema!.parse(data) as UserInfo;
  },
  async changePassword(dto: ChangePasswordDto): Promise<{ success: true; token: string; user: UserInfo }> {
    const { bodySchema, path, responseSchema } = authContracts.changePassword;
    const body = parseAuthBody(bodySchema, dto);
    const data = await http.post<never, unknown>(path, body);
    return responseSchema!.parse(data) as { success: true; token: string; user: UserInfo };
  },
};

function parseAuthBody(schema: z.ZodType | undefined, body: unknown): unknown {
  if (!schema) return body;
  const result = schema.safeParse(body);
  if (result.success) return result.data;
  const failure = validationFailure(result.error);
  throw new RequestError(failure.code, failure.message, failure.details);
}
