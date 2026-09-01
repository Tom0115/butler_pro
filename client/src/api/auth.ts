import { http } from './client';
import {
  authContracts,
  type ChangePasswordDto,
  type LoginDto,
  type LoginResult,
  type UserInfo,
} from '@butler/api-contracts';

/** auth 接口（契约类型自动流转；登录页自行处理错误，不走默认弹点） */
export const authApi = {
  async login(dto: LoginDto): Promise<LoginResult> {
    const { bodySchema, path, responseSchema } = authContracts.login;
    const body = bodySchema!.parse(dto); // 前端先行校验，错误由登录页 catch 展示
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
    const body = bodySchema!.parse(dto);
    const data = await http.post<never, unknown>(path, body);
    return responseSchema!.parse(data) as { success: true; token: string; user: UserInfo };
  },
};
