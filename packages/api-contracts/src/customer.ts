import { z } from 'zod';
import { defineEndpoint } from './core/endpoint.js';
import { PageQuerySchema, PageResultSchema } from './core/pagination.js';
import { nullableTextAreaField, nullableTextField, nullableTightTextField, requiredTextField, searchKeyword } from './core/text-field.js';
import { TEXT_LIMITS } from './core/text-limits.js';
import { idField, idListField, versionField } from './core/number-field.js';
import { BatchDeleteResultSchema, BatchStatusResultSchema } from './core/batch-result.js';
import { fieldList } from './core/field-list.js';

// ---------------- 常量 ----------------

export const CUSTOMER_STATUS = {
  ENABLED: 'enabled',
  DISABLED: 'disabled',
} as const;

export type CustomerStatus = (typeof CUSTOMER_STATUS)[keyof typeof CUSTOMER_STATUS];

export const CUSTOMER_STATUS_NAMES: Record<CustomerStatus, string> = {
  enabled: '启用',
  disabled: '停用',
};

const customerStatusSchema = z.enum([CUSTOMER_STATUS.ENABLED, CUSTOMER_STATUS.DISABLED]);

export const CUSTOMER_TEXT_LIMITS = {
  name: 100,
  contact: 50,
  phone: 20,
  address: 200,
  email: 100,
  wechat: 50,
  taxNo: 50,
  bankName: 100,
  bankAccount: 50,
} as const;

const customerNameSchema = requiredTextField('客户名称', CUSTOMER_TEXT_LIMITS.name);

// ---------------- DTO（读） ----------------

export const CustomerDtoSchema = z.object({
  id: idField(),
  name: z.string(),
  status: customerStatusSchema,
  contact: z.string().nullable(),
  phone: z.string().nullable(),
  address: z.string().nullable(),
  email: z.string().nullable(),
  wechat: z.string().nullable(),
  taxNo: z.string().nullable(),
  bankName: z.string().nullable(),
  bankAccount: z.string().nullable(),
  remark: z.string().nullable(),
  createdAt: z.string(),
  version: versionField(),
});

export type CustomerDto = z.infer<typeof CustomerDtoSchema>;

const CustomerOptionSchema = CustomerDtoSchema.pick({
  id: true,
  name: true,
  status: true,
}).extend({
  searchText: z.string(),
});

export const CustomerListRowSchema = CustomerDtoSchema;

export type CustomerListRow = z.infer<typeof CustomerListRowSchema>;

// ---------------- 查询 ----------------

export const CustomerListQuerySchema = PageQuerySchema.extend({
  keyword: searchKeyword(),
  status: customerStatusSchema.optional(),
});

export type CustomerListQuery = z.infer<typeof CustomerListQuerySchema>;

// ---------------- 批量 ----------------

export const CustomerBatchIdsSchema = z.strictObject({
  ids: idListField({ max: 200, emptyMessage: '请先勾选客户', maxMessage: '单次最多 200 个客户' }),
});

export type CustomerBatchIdsDto = z.infer<typeof CustomerBatchIdsSchema>;

export const CustomerBatchStatusSchema = CustomerBatchIdsSchema.extend({
  status: customerStatusSchema,
});

export type CustomerBatchStatusDto = z.infer<typeof CustomerBatchStatusSchema>;

// ---------------- 保存 ----------------

export const CustomerSaveSchema = z.strictObject({
  name: customerNameSchema,
  contact: nullableTextField('联系人', CUSTOMER_TEXT_LIMITS.contact).optional(),
  phone: nullableTightTextField('电话', CUSTOMER_TEXT_LIMITS.phone).optional(),
  address: nullableTextField('地址', CUSTOMER_TEXT_LIMITS.address).optional(),
  email: nullableTightTextField('邮箱', CUSTOMER_TEXT_LIMITS.email).optional(),
  wechat: nullableTightTextField('微信号', CUSTOMER_TEXT_LIMITS.wechat).optional(),
  taxNo: nullableTightTextField('税号', CUSTOMER_TEXT_LIMITS.taxNo).optional(),
  bankName: nullableTextField('开户行', CUSTOMER_TEXT_LIMITS.bankName).optional(),
  bankAccount: nullableTightTextField('银行账号', CUSTOMER_TEXT_LIMITS.bankAccount).optional(),
  remark: nullableTextAreaField('备注', TEXT_LIMITS.remark).optional(),
});

export type CustomerSaveDto = z.infer<typeof CustomerSaveSchema>;

export const CUSTOMER_SAVE_FIELDS = fieldList(CustomerSaveSchema);

const CustomerUpdateBodySchema = CustomerSaveSchema.partial().extend({
  id: idField(),
  status: customerStatusSchema.optional(),
  version: versionField(),
});

export const CUSTOMER_UPDATE_FIELDS = fieldList(CustomerUpdateBodySchema, 'id', 'version');

export const CustomerUpdateSchema = CustomerUpdateBodySchema.refine(
  (v) => CUSTOMER_UPDATE_FIELDS.some((k) => v[k] !== undefined),
  {
    message: '至少要提交一个要改动的字段',
    path: ['name'],
  },
);

export type CustomerUpdateDto = z.infer<typeof CustomerUpdateSchema>;

// ---------------- 命令体（详情/删除） ----------------

export const CustomerIdSchema = z.object({
  id: idField(),
});

export type CustomerIdDto = z.infer<typeof CustomerIdSchema>;

export const CustomerDeleteSchema = z.strictObject({
  id: idField(),
  version: versionField(),
});
export type CustomerDeleteDto = z.infer<typeof CustomerDeleteSchema>;

// ---------------- 随手建 ----------------

export const CustomerEnsureSchema = z.strictObject({
  name: customerNameSchema,
});

export type CustomerEnsureDto = z.infer<typeof CustomerEnsureSchema>;

export const CustomerEnsureResultSchema = z.object({
  id: idField(),
  name: z.string(),
  created: z.boolean(),
});

export type CustomerEnsureResult = z.infer<typeof CustomerEnsureResultSchema>;

// ---------------- 端点 ----------------

export const customerContracts = {
  customerList: defineEndpoint('POST', '/customer/list', {
    body: CustomerListQuerySchema,
    response: PageResultSchema(CustomerListRowSchema),
  }),
  customerOptions: defineEndpoint('POST', '/customer/options', {
    response: z.object({
      list: z.array(CustomerOptionSchema),
    }),
  }),
  customerCreate: defineEndpoint('POST', '/customer/create', {
    body: CustomerSaveSchema,
    response: CustomerDtoSchema,
  }),
  customerUpdate: defineEndpoint('POST', '/customer/update', {
    body: CustomerUpdateSchema,
    response: CustomerDtoSchema,
  }),
  customerDelete: defineEndpoint('POST', '/customer/delete', {
    body: CustomerDeleteSchema,
    response: z.object({ success: z.literal(true) }),
  }),
  customerEnsure: defineEndpoint('POST', '/customer/ensure', {
    body: CustomerEnsureSchema,
    response: CustomerEnsureResultSchema,
  }),
  customerBatchDelete: defineEndpoint('POST', '/customer/batch-delete', {
    body: CustomerBatchIdsSchema,
    response: BatchDeleteResultSchema,
  }),
  customerBatchStatus: defineEndpoint('POST', '/customer/batch-status', {
    body: CustomerBatchStatusSchema,
    response: BatchStatusResultSchema,
  }),
  customerDetail: defineEndpoint('POST', '/customer/detail', {
    body: CustomerIdSchema,
    response: CustomerDtoSchema,
  }),
};
