import { z } from 'zod';
import { defineEndpoint } from './core/endpoint.js';
import { tightTextField } from './core/text-field.js';
import { TEXT_LIMITS } from './core/text-limits.js';
import { countField, idField } from './core/number-field.js';

// Auth 契约（登录/改密/重置）；JWT payload 声明见下（tokenVersion 用于改密/重置后使旧 token 立即失效）。

// ---------------- 常量 ----------------

// bcrypt 只取前 72 字节，超出静默丢弃（实测 100 个 'a' 与 100 个 'a' + 'XYZ' 对同一 hash 比对全 true）；不设上限则后半段形同虚设且无提示；按字节而非字符（'密' 3 字节，24 个汉字即满 72，卡住字节等于同时卡住字符数）；用 TextEncoder 而非 Buffer（本包也打进前端 bundle）。
export const PASSWORD_MAX_BYTES = 72;

const byteLength = (v: string): number => new TextEncoder().encode(v).length;

// 密码字段件：新建/重置/改密三处同源（登录密码不归它管——登录密码只验非空，见 LoginRequestSchema）
export const newPasswordSchema = z
  .string()
  .min(1, '请输入密码')
  .refine(
    (v) => byteLength(v) <= PASSWORD_MAX_BYTES,
    `密码最长 ${PASSWORD_MAX_BYTES} 字节（1 个汉字占 3 字节）`,
  );

// ---------------- DTO（读） ----------------

export const UserInfoDtoSchema = z.object({
  id: idField(),
  username: z.string(),
  name: z.string(),
});

export type UserInfoDto = z.infer<typeof UserInfoDtoSchema>;

export const LoginResultSchema = z.object({
  token: z.string(),
  user: UserInfoDtoSchema,
});

export type LoginResult = z.infer<typeof LoginResultSchema>;

// ---------------- 基础设施 ----------------

/** JWT payload 声明：token 只携带身份与版本（sub/tokenVersion），username/name 等资料以库为准（守卫每请求回读）；tokenVersion 用于改密/重置/停用后使旧 token 立即失效。旧 token 多余 claims 不参与校验。 */
export const JwtPayloadSchema = z.object({
  sub: z.string(),
  tokenVersion: countField('token 版本'),
});

export type JwtPayload = z.infer<typeof JwtPayloadSchema>;

// ---------------- 命令体 ----------------

export const LoginRequestSchema = z.strictObject({
  // 用户名与创建口径同源（去全部空白 + 长度护栏），避免登录输入与建档口径不一致
  username: tightTextField('用户名', TEXT_LIMITS.username, { min: 1, minMessage: '请输入用户名' }),
  // 密码是逐字节凭据：不做任何清洗/归一（会改变合法密码），只校验非空
  password: z.string().min(1, '请输入密码'),
});

export type LoginRequest = z.infer<typeof LoginRequestSchema>;

export const ChangePasswordSchema = z.strictObject({
  oldPassword: z.string().min(1, '请输入原密码'),
  newPassword: newPasswordSchema,
});

export type ChangePasswordDto = z.infer<typeof ChangePasswordSchema>;

// ---------------- 端点 ----------------

export const authContracts = {
  login: defineEndpoint('POST', '/auth/login', {
    body: LoginRequestSchema,
    response: LoginResultSchema,
  }),
  me: defineEndpoint('POST', '/auth/me', { response: UserInfoDtoSchema }),
  // 改密后旧 token 立即失效：响应携带新 token 与最新用户信息，前端直接替换登录态
  changePassword: defineEndpoint('POST', '/auth/change-password', {
    body: ChangePasswordSchema,
    response: z.object({
      success: z.literal(true),
      token: z.string(),
      user: UserInfoDtoSchema,
    }),
  }),
};
