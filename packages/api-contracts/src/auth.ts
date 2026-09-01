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

/** JWT payload 声明（tokenVersion 用于改密/重置后使旧 token 立即失效） */
export const JwtPayloadSchema = z.object({
  sub: z.string(),
  username: z.string(),
  name: z.string(),
  tokenVersion: z.number().int(),
});

export type JwtPayload = z.infer<typeof JwtPayloadSchema>;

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
  // 改密后旧 token 立即失效：响应携带新 token 与最新用户信息，前端直接替换登录态
  changePassword: defineEndpoint('POST', '/auth/change-password', {
    body: ChangePasswordSchema,
    response: z.object({
      success: z.literal(true),
      token: z.string(),
      user: UserInfoSchema,
    }),
  }),
};
