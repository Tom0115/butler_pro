import { z } from 'zod';
import { defineEndpoint, PageQuerySchema, PageResultSchema } from './core/endpoint.js';
import { dateString, refineDateWindow } from './core/date-field.js';
import { newPasswordSchema } from './core/password-policy.js';
import { USER_STATUS } from './core/constants.js';
import { nullableTextAreaField, requiredTextField, searchKeyword } from './core/text-field.js';
import { idField, optionalIdField } from './core/number-field.js';

// ---------------------------------------------------------------------------
// 系统管理契约：用户管理 + 操作日志（权限码 system.user）
// ---------------------------------------------------------------------------

// 状态 wire 枚举只此一份（零外部消费故不导出）
const userStatusSchema = z.enum([USER_STATUS.ENABLED, USER_STATUS.DISABLED]);

export const UserListQuerySchema = PageQuerySchema.extend({
  username: searchKeyword(100),
  name: searchKeyword(100),
  status: userStatusSchema.optional(),
});

export type UserListQuery = z.infer<typeof UserListQuerySchema>;

export const UserDtoSchema = z.object({
  id: idField(),
  username: z.string(),
  name: z.string(),
  roleId: idField(),
  roleName: z.string(),
  status: userStatusSchema,
  mustChangePassword: z.boolean(),
  lastLoginAt: z.string().nullable(), // 'YYYY-MM-DD HH:mm:ss'
  remark: z.string().nullable(),
  createdAt: z.string(),
});

export type UserDto = z.infer<typeof UserDtoSchema>;

export const RoleOptionSchema = z.object({ id: idField(), name: z.string() });
export type RoleOption = z.infer<typeof RoleOptionSchema>;

export const UserCreateSchema = z.object({
  // 登录名：剥不可见字符 + trim（防视觉同名实异），长度护栏保留；searchable: false 同 auth.ts
  username: requiredTextField('用户名', 50, {
    min: 2,
    minMessage: '用户名至少 2 位',
    maxMessage: '用户名最长 50 位',
    searchable: false,
  }),
  name: requiredTextField('用户名称', 50),
  password: newPasswordSchema,
  roleId: idField(),
  remark: nullableTextAreaField('备注', 200).optional(),
});

export type UserCreateDto = z.infer<typeof UserCreateSchema>;

export const UserUpdateSchema = z.object({
  id: idField(),
  name: requiredTextField('用户名称', 50),
  roleId: idField(),
  remark: nullableTextAreaField('备注', 200).optional(),
});

export type UserUpdateDto = z.infer<typeof UserUpdateSchema>;

export const UserResetPasswordSchema = z.object({
  id: idField(),
  newPassword: newPasswordSchema,
});

export type UserResetPasswordDto = z.infer<typeof UserResetPasswordSchema>;

export const UserIdSchema = z.object({ id: idField() });
export type UserIdDto = z.infer<typeof UserIdSchema>;

export const LogListQuerySchema = refineDateWindow(
  PageQuerySchema.extend({
    module: searchKeyword(100),
    userId: optionalIdField(),
    startDate: dateString.optional(), // 'YYYY-MM-DD'
    endDate: dateString.optional(),
  }),
  'startDate',
  'endDate',
);

export type LogListQuery = z.infer<typeof LogListQuerySchema>;

export const LogDtoSchema = z.object({
  id: idField(),
  username: z.string(), // 操作人（快照，用户删除后仍可读）
  moduleName: z.string(), // 中文模块名
  actionName: z.string(), // 中文动作名
  targetDesc: z.string().nullable(),
  detail: z.string().nullable(), // 变更快照（格式化 JSON 字符串）
  ip: z.string().nullable(),
  createdAt: z.string(),
});

export type LogDto = z.infer<typeof LogDtoSchema>;

export const systemContracts = {
  userList: defineEndpoint('POST', '/system/user/list', {
    body: UserListQuerySchema,
    response: PageResultSchema(UserDtoSchema),
  }),
  roleOptions: defineEndpoint('POST', '/system/user/role-options', {
    response: z.object({ list: z.array(RoleOptionSchema) }),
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
  logList: defineEndpoint('POST', '/system/log/list', {
    body: LogListQuerySchema,
    response: PageResultSchema(LogDtoSchema),
  }),
};
