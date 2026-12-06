import { z } from 'zod';
import { newPasswordSchema } from '../auth.js';
import { defineEndpoint } from '../core/endpoint.js';
import { PageQuerySchema, PageResultSchema } from '../core/pagination.js';
import { nullableTextAreaField, requiredTextField, searchKeyword, tightTextField } from '../core/text-field.js';
import { idField } from '../core/number-field.js';
import { TEXT_LIMITS } from '../core/text-limits.js';

// ---------------- 常量 ----------------

/** 用户状态（对应 Prisma enum UserStatus） */
export const USER_STATUS = {
  ENABLED: 'enabled',
  DISABLED: 'disabled',
} as const;

export type UserStatus = (typeof USER_STATUS)[keyof typeof USER_STATUS];

export const USER_NAME_MAX = 50;

export const USER_STATUS_NAMES: Record<UserStatus, string> = {
  enabled: '启用',
  disabled: '停用',
};

// 状态 wire 枚举只此一份（零外部消费故不导出）
const userStatusSchema = z.enum([USER_STATUS.ENABLED, USER_STATUS.DISABLED]);

// ---------------- DTO（读） ----------------

export const UserDtoSchema = z.object({
  id: idField(),
  username: z.string(),
  name: z.string(),
  status: userStatusSchema,
  lastLoginAt: z.string().nullable(), // 'YYYY-MM-DD HH:mm:ss'
  remark: z.string().nullable(),
  createdAt: z.string(),
});

export type UserDto = z.infer<typeof UserDtoSchema>;

// ---------------- 查询 ----------------

export const UserListQuerySchema = PageQuerySchema.extend({
  username: searchKeyword(),
  name: searchKeyword(),
  status: userStatusSchema.optional(),
});

export type UserListQuery = z.infer<typeof UserListQuerySchema>;

// ---------------- 保存 ----------------

export const UserCreateSchema = z.strictObject({
  // 登录名：剥不可见字符 + trim（防视觉同名实异），长度护栏保留
  username: tightTextField('用户名', TEXT_LIMITS.username, {
    min: 2,
    minMessage: '用户名至少 2 位',
    maxMessage: '用户名最长 50 位',
  }),
  name: requiredTextField('用户名称', USER_NAME_MAX),
  password: newPasswordSchema,
  remark: nullableTextAreaField('备注', TEXT_LIMITS.remark).optional(),
});

export type UserCreateDto = z.infer<typeof UserCreateSchema>;

export const UserUpdateSchema = z.strictObject({
  id: idField(),
  name: requiredTextField('用户名称', USER_NAME_MAX),
  remark: nullableTextAreaField('备注', TEXT_LIMITS.remark).optional(),
});

export type UserUpdateDto = z.infer<typeof UserUpdateSchema>;

export const UserResetPasswordSchema = z.strictObject({
  id: idField(),
  newPassword: newPasswordSchema,
});

export type UserResetPasswordDto = z.infer<typeof UserResetPasswordSchema>;

// ---------------- 命令体 ----------------

export const UserIdSchema = z.strictObject({ id: idField() });
export type UserIdDto = z.infer<typeof UserIdSchema>;

// ---------------- 端点 ----------------

export const userContracts = {
  userList: defineEndpoint('POST', '/system/user/list', {
    body: UserListQuerySchema,
    response: PageResultSchema(UserDtoSchema),
  }),
  userCreate: defineEndpoint('POST', '/system/user/create', {
    body: UserCreateSchema,
    response: UserDtoSchema,
  }),
  userUpdate: defineEndpoint('POST', '/system/user/update', {
    body: UserUpdateSchema,
    response: UserDtoSchema,
  }),
  userResetPassword: defineEndpoint('POST', '/system/user/reset-password', {
    body: UserResetPasswordSchema,
    response: z.object({ success: z.literal(true) }),
  }),
  userToggleStatus: defineEndpoint('POST', '/system/user/toggle-status', {
    body: UserIdSchema,
    response: UserDtoSchema,
  }),
};
