import { z } from 'zod';
import { defineEndpoint } from './endpoint.js';

// ---------------------------------------------------------------------------
// Auth 契约
// ---------------------------------------------------------------------------

export const LoginSchema = z.object({
  username: z.string().min(1, '请输入用户名'),
  password: z.string().min(1, '请输入密码'),
});

export type LoginDto = z.infer<typeof LoginSchema>;

export const UserInfoSchema = z.object({
  id: z.number(),
  username: z.string(),
  name: z.string(),
  role: z.string(),
  permissions: z.array(z.string()),
  mustChangePassword: z.boolean(),
});

export type UserInfo = z.infer<typeof UserInfoSchema>;

export const LoginResultSchema = z.object({
  token: z.string(),
  user: UserInfoSchema,
});

export type LoginResult = z.infer<typeof LoginResultSchema>;

export const ChangePasswordSchema = z.object({
  oldPassword: z.string().min(1, '请输入原密码'),
  newPassword: z.string().min(6, '新密码至少 6 位'),
});

export type ChangePasswordDto = z.infer<typeof ChangePasswordSchema>;

export const authContracts = {
  login: defineEndpoint('POST', '/auth/login', {
    body: LoginSchema,
    response: LoginResultSchema,
  }),
  me: defineEndpoint('POST', '/auth/me', { response: UserInfoSchema }),
  changePassword: defineEndpoint('POST', '/auth/change-password', {
    body: ChangePasswordSchema,
    response: z.object({ success: z.literal(true) }),
  }),
};
