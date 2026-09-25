import { z } from 'zod';
import { defineEndpoint, PageQuerySchema, PageResultSchema } from './endpoint.js';
import { signedMoneyDtoSchema, signedMoneySchema } from './money.js';

// ---------------------------------------------------------------------------
// 供应商 / 客户（REQUIREMENTS 3.1 / 5.7）：
// 名称唯一防重；期初应付/应收随建档录入；当前余额不落表（M5 流水推导）。
// 删除保护：被商品设为默认供应商 → SetNull 不拦删；被采购/销售单引用 → M3/M4 落地后 FK 兜底。
// ---------------------------------------------------------------------------

export const SupplierDtoSchema = z.object({
  id: z.number(),
  name: z.string(),
  contact: z.string().nullable(),
  phone: z.string().nullable(),
  address: z.string().nullable(),
  email: z.string().nullable(),
  wechat: z.string().nullable(),
  /** 期初应付（>0 = 我欠他，<0 = 已预付） */
  openingBalance: signedMoneyDtoSchema(),
  remark: z.string().nullable(),
  createdAt: z.string(),
});

export type SupplierDto = z.infer<typeof SupplierDtoSchema>;

export const SupplierListQuerySchema = PageQuerySchema.extend({
  keyword: z.string().optional(),
});

export type SupplierListQuery = z.infer<typeof SupplierListQuerySchema>;

export const SupplierSaveSchema = z.object({
  name: z.string().min(1, '请输入供应商名称').max(100),
  contact: z.string().max(50).nullable().default(null),
  phone: z.string().max(20).nullable().default(null),
  address: z.string().max(200).nullable().default(null),
  email: z.string().max(100).nullable().default(null),
  wechat: z.string().max(50).nullable().default(null),
  openingBalance: signedMoneySchema('期初应付须为数字').default('0'), // money.md：金额两位小数，可负（负 = 已预付）
  remark: z.string().max(200).nullable().default(null),
});

export type SupplierSaveDto = z.infer<typeof SupplierSaveSchema>;

export const SupplierIdSchema = z.object({ id: z.number().int() });
export type SupplierIdDto = z.infer<typeof SupplierIdSchema>;

// ---------------- 客户 ----------------

/** 客户状态：停用 = 退出开单候选与随手建（历史单据/余额/收款不受影响），封闭小集合 */
export const CUSTOMER_STATUS = {
  ENABLED: 'enabled',
  DISABLED: 'disabled',
} as const;

export type CustomerStatus = (typeof CUSTOMER_STATUS)[keyof typeof CUSTOMER_STATUS];

export const CUSTOMER_STATUS_NAMES: Record<CustomerStatus, string> = {
  enabled: '启用',
  disabled: '停用',
};

export const CustomerDtoSchema = z.object({
  id: z.number(),
  name: z.string(),
  status: z.enum(['enabled', 'disabled']),
  contact: z.string().nullable(),
  phone: z.string().nullable(),
  address: z.string().nullable(),
  email: z.string().nullable(),
  wechat: z.string().nullable(),
  taxNo: z.string().nullable(),
  bankName: z.string().nullable(),
  bankAccount: z.string().nullable(),
  /** 期初应收 */
  openingBalance: signedMoneyDtoSchema(),
  /** 信用额度（赊账上限软提示；null = 不限） */
  creditLimit: z.string().nullable(),
  remark: z.string().nullable(),
  createdAt: z.string(),
});

export type CustomerDto = z.infer<typeof CustomerDtoSchema>;

/** 客户列表行 = 客户档案 + 实时总欠款（期初 + 累计销售 − 收款 − 退货，资金模块推导，仅列表返回） */
export const CustomerListRowDtoSchema = CustomerDtoSchema.extend({
  balance: signedMoneyDtoSchema(),
});

export type CustomerListRowDto = z.infer<typeof CustomerListRowDtoSchema>;

export const CustomerListQuerySchema = PageQuerySchema.extend({
  keyword: z.string().optional(),
  /** 欠款筛选（按实时总欠款 balance）：zero = 零欠款（余额 ≤ 0，含预收/多收）；owe = 有欠款（余额 > 0）。缺省 = 全部 */
  debtFilter: z.enum(['zero', 'owe']).optional(),
  /** 状态筛选：开单候选下拉等"新引用"场景传 enabled；缺省 = 全部（含停用，档案管理视角） */
  status: z.enum(['enabled', 'disabled']).optional(),
});

export type CustomerListQuery = z.infer<typeof CustomerListQuerySchema>;

/** 客户批量删除的选中 id 集合（上限同商品批量操作） */
export const CustomerBatchIdsSchema = z.object({
  ids: z.array(z.number().int()).min(1, '请先勾选客户').max(200, '单次最多 200 个客户'),
});

export type CustomerBatchIdsDto = z.infer<typeof CustomerBatchIdsSchema>;

export const CustomerBatchDeleteResultSchema = z.object({
  deleted: z.number().int(),
  skipped: z.array(
    z.object({
      id: z.number().int(),
      name: z.string(),
      reason: z.string(),
    }),
  ),
});

export type CustomerBatchDeleteResult = z.infer<typeof CustomerBatchDeleteResultSchema>;

export const CustomerSaveSchema = z.object({
  name: z.string().min(1, '请输入客户名称').max(100),
  contact: z.string().max(50).nullable().default(null),
  phone: z.string().max(20).nullable().default(null),
  address: z.string().max(200).nullable().default(null),
  email: z.string().max(100).nullable().default(null),
  wechat: z.string().max(50).nullable().default(null),
  taxNo: z.string().max(50).nullable().default(null),
  bankName: z.string().max(100).nullable().default(null),
  bankAccount: z.string().max(50).nullable().default(null),
  openingBalance: signedMoneySchema('期初应收须为数字').default('0'), // money.md：金额两位小数，可负（负 = 多收）
  /** 信用额度（赊账上限软提示；空/0 视为不限） */
  creditLimit: z.string().nullable().default(null),
  remark: z.string().max(200).nullable().default(null),
  /** 仅编辑有效（undefined = 不改动，启停走列表行内开关）；新建恒为启用 */
  status: z.enum(['enabled', 'disabled']).optional(),
});

export type CustomerSaveDto = z.infer<typeof CustomerSaveSchema>;

export const CustomerIdSchema = z.object({ id: z.number().int() });
export type CustomerIdDto = z.infer<typeof CustomerIdSchema>;

// ---------------- 端点 ----------------

export const partnerContracts = {
  supplierList: defineEndpoint('POST', '/partner/supplier/list', {
    body: SupplierListQuerySchema,
    response: PageResultSchema(SupplierDtoSchema),
  }),
  supplierCreate: defineEndpoint('POST', '/partner/supplier/create', {
    body: SupplierSaveSchema,
    response: SupplierDtoSchema,
  }),
  supplierUpdate: defineEndpoint('POST', '/partner/supplier/update', {
    body: SupplierSaveSchema.extend({ id: z.number().int() }),
    response: SupplierDtoSchema,
  }),
  supplierDelete: defineEndpoint('POST', '/partner/supplier/delete', {
    body: SupplierIdSchema,
    response: z.object({ success: z.literal(true) }),
  }),
  supplierDetail: defineEndpoint('POST', '/partner/supplier/detail', {
    body: SupplierIdSchema,
    response: SupplierDtoSchema,
  }),

  customerList: defineEndpoint('POST', '/partner/customer/list', {
    body: CustomerListQuerySchema,
    response: PageResultSchema(CustomerListRowDtoSchema),
  }),
  customerCreate: defineEndpoint('POST', '/partner/customer/create', {
    body: CustomerSaveSchema,
    response: CustomerDtoSchema,
  }),
  customerUpdate: defineEndpoint('POST', '/partner/customer/update', {
    body: CustomerSaveSchema.extend({ id: z.number().int() }),
    response: CustomerDtoSchema,
  }),
  customerDelete: defineEndpoint('POST', '/partner/customer/delete', {
    body: CustomerIdSchema,
    response: z.object({ success: z.literal(true) }),
  }),
  customerBatchDelete: defineEndpoint('POST', '/partner/customer/batch-delete', {
    body: CustomerBatchIdsSchema,
    response: CustomerBatchDeleteResultSchema,
  }),
  customerDetail: defineEndpoint('POST', '/partner/customer/detail', {
    body: CustomerIdSchema,
    response: CustomerDtoSchema,
  }),
};
