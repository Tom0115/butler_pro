import { z } from 'zod';
import { defineEndpoint } from './core/endpoint.js';
import { PageQuerySchema, PageResultSchema } from './core/pagination.js';
import { dateString, refineDateWindow } from './core/date-field.js';
import { newPasswordSchema } from './core/password-policy.js';
import { nullableTextAreaField, requiredTextField, searchKeyword, tightTextField } from './core/text-field.js';
import { idField, optionalIdField } from './core/number-field.js';

// ---------------- 用户状态 ----------------

/** 用户状态（对应 Prisma enum UserStatus） */
export const USER_STATUS = {
  ENABLED: 'enabled',
  DISABLED: 'disabled',
} as const;

export type UserStatus = (typeof USER_STATUS)[keyof typeof USER_STATUS];

export const USER_STATUS_NAMES: Record<UserStatus, string> = {
  enabled: '启用',
  disabled: '停用',
};

// ---------------- 操作日志词表 ----------------

/** 操作日志模块（7 个，封闭集合；日志表 module 用 varchar，取值唯一来源在此） */
export const LOG_MODULES = {
  AUTH: 'auth',
  SYSTEM: 'system',
  PRODUCT: 'product',
  CUSTOMER: 'customer',
  SALE: 'sale',
  PURCHASE: 'purchase',
  INVENTORY: 'inventory',
} as const;

export type LogModule = (typeof LOG_MODULES)[keyof typeof LOG_MODULES];

export const LOG_MODULE_NAMES: Record<LogModule, string> = {
  auth: '认证',
  system: '系统',
  product: '基础资料',
  customer: '客户',
  sale: '销售',
  purchase: '进货',
  inventory: '库存',
};

/** 日志模块下拉选项（前端筛选直接用） */
export const LOG_MODULE_OPTIONS = Object.entries(LOG_MODULE_NAMES).map(
  ([value, label]) => ({ value, label }),
);

/** 操作日志动作（开放集合：随里程碑扩充） */
export const LOG_ACTIONS = {
  LOGIN: 'login',
  LOGIN_FAILED: 'login_failed',
  CHANGE_PASSWORD: 'change_password',
  USER_CREATE: 'user_create',
  USER_UPDATE: 'user_update',
  USER_RESET_PASSWORD: 'user_reset_password',
  USER_TOGGLE_STATUS: 'user_toggle_status',
  BRAND_CREATE: 'brand_create',
  BRAND_UPDATE: 'brand_update',
  BRAND_DELETE: 'brand_delete',
  BRAND_BATCH_STATUS: 'brand_batch_status',
  BRAND_BATCH_DELETE: 'brand_batch_delete',
  UNIT_CREATE: 'unit_create',
  UNIT_UPDATE: 'unit_update',
  UNIT_DELETE: 'unit_delete',
  UNIT_BATCH_STATUS: 'unit_batch_status',
  UNIT_BATCH_DELETE: 'unit_batch_delete',
  CATEGORY_CREATE: 'category_create',
  CATEGORY_UPDATE: 'category_update',
  CATEGORY_SORT: 'category_sort',
  CATEGORY_DELETE: 'category_delete',
  PRODUCT_CREATE: 'product_create',
  PRODUCT_UPDATE: 'product_update',
  PRODUCT_DELETE: 'product_delete',
  PRODUCT_IMPORT: 'product_import',
  PRODUCT_BATCH_CATEGORY: 'product_batch_category',
  PRODUCT_BATCH_STATUS: 'product_batch_status',
  PRODUCT_BATCH_DELETE: 'product_batch_delete',
  PRODUCT_UPDATE_PRICE: 'product_update_price',
  BRAND_ENSURE: 'brand_ensure',
  CUSTOMER_CREATE: 'customer_create',
  CUSTOMER_UPDATE: 'customer_update',
  CUSTOMER_DELETE: 'customer_delete',
  CUSTOMER_BATCH_DELETE: 'customer_batch_delete',
  CUSTOMER_BATCH_STATUS: 'customer_batch_status',
  CUSTOMER_ENSURE: 'customer_ensure',
  SALES_CREATE: 'sales_create',
  SALES_UPDATE: 'sales_update',
  SALES_CANCEL: 'sales_cancel',
  SALES_INVOICE_UPDATE: 'sales_invoice_update',
  SALES_RETURN_CREATE: 'sale_return_create',
  SALES_RETURN_UPDATE: 'sale_return_update',
  SALES_RETURN_CANCEL: 'sale_return_cancel',
  PURCHASE_CREATE: 'purchase_create',
  PURCHASE_UPDATE: 'purchase_update',
  PURCHASE_CANCEL: 'purchase_cancel',
  ADJUST_CREATE: 'adjust_create',
} as const;

export type LogAction = (typeof LOG_ACTIONS)[keyof typeof LOG_ACTIONS];

export const LOG_ACTION_NAMES: Record<LogAction, string> = {
  login: '登录',
  login_failed: '登录失败',
  change_password: '修改密码',
  user_create: '新增用户',
  user_update: '编辑用户',
  user_reset_password: '重置用户密码',
  user_toggle_status: '启用/停用用户',
  brand_create: '新增品牌',
  brand_update: '编辑品牌',
  brand_delete: '删除品牌',
  brand_batch_status: '品牌批量启停',
  brand_batch_delete: '品牌批量删除',
  unit_create: '新增单位',
  unit_update: '编辑单位',
  unit_delete: '删除单位',
  unit_batch_status: '单位批量启停',
  unit_batch_delete: '单位批量删除',
  category_create: '新增分类',
  category_update: '编辑分类',
  category_sort: '分类排序',
  category_delete: '删除分类',
  product_create: '新增商品',
  product_update: '编辑商品',
  product_delete: '删除商品',
  product_import: '商品批量导入',
  product_batch_category: '商品批量改分类',
  product_batch_status: '商品批量启停',
  product_batch_delete: '商品批量删除',
  brand_ensure: '品牌随手建',
  customer_create: '新增客户',
  customer_update: '编辑客户',
  customer_delete: '删除客户',
  customer_batch_delete: '批量删除客户',
  customer_batch_status: '批量启停客户',
  customer_ensure: '客户随手建',
  product_update_price: '商品改价',
  sales_create: '新增销售单',
  sales_update: '编辑销售单',
  sales_cancel: '作废销售单',
  sales_invoice_update: '销售单开票标记',
  sale_return_create: '新增销售退换货',
  sale_return_update: '编辑销售退货单',
  sale_return_cancel: '作废销售退换货',
  purchase_create: '新建进货单',
  purchase_update: '编辑进货单',
  purchase_cancel: '作废进货单',
  adjust_create: '报损报溢调整',
};

// 系统管理契约：用户管理 + 操作日志（2026-11-02 起无权限码，登录即可）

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
  // 登录名：剥不可见字符 + trim（防视觉同名实异），长度护栏保留
  username: tightTextField('用户名', 50, {
    min: 2,
    minMessage: '用户名至少 2 位',
    maxMessage: '用户名最长 50 位',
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
