import { z } from 'zod';
import { defineEndpoint } from './core/endpoint.js';
import { PageQuerySchema, PageResultSchema } from './core/pagination.js';
import { nullableTextAreaField, nullableTextField, nullableTightTextField, requiredTextField, searchKeyword } from './core/text-field.js';
import { idField, idListField, versionField } from './core/number-field.js';
import { TEXT_LIMITS } from './core/text-limits.js';
import {
  BatchDeleteResultSchema,
  BatchStatusResultSchema,
  type BatchDeleteResult,
  type BatchStatusResult,
} from './core/batch-result.js';
import { fieldList } from './core/field-list.js';

// 客户（REQUIREMENTS 3.1 / 5.7）：名称唯一防重，删除保护由 FK 兜底（被销售单/退货单引用即拒）；无供应商半边（供应商不建档）；文件内段序（backend.md 约定）：常量 → DTO（读）→ 查询 → 保存 → 端点

/** 客户状态：停用 = 退出开单候选与随手建（历史单据不受影响），封闭小集合 */
export const CUSTOMER_STATUS = {
  ENABLED: 'enabled',
  DISABLED: 'disabled',
} as const;

export type CustomerStatus = (typeof CUSTOMER_STATUS)[keyof typeof CUSTOMER_STATUS];

export const CUSTOMER_STATUS_NAMES: Record<CustomerStatus, string> = {
  enabled: '启用',
  disabled: '停用',
};

// 状态 wire 枚举只此一份（零外部消费故不导出）：本文件四处引用同一实例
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

// 客户名输入规则只此一份：保存与随手建共用（名域工厂：剥不可见字符 + trim 防重档；大小写变体的重档由服务层忽略大小写预检拦截）
const customerNameSchema = requiredTextField('客户名称', CUSTOMER_TEXT_LIMITS.name);

export const CUSTOMER_OPTIONS_LIMIT = 50;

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

export const CustomerOptionSchema = CustomerDtoSchema.pick({
  id: true,
  name: true,
  status: true,
});

export type CustomerOption = z.infer<typeof CustomerOptionSchema>;

// 客户列表行：与 DTO 完全同形（列表行独立命名，将来加运行时聚合列时可分化而不动读模型；与品牌域 BrandListRowSchema 同构）
export const CustomerListRowSchema = CustomerDtoSchema;

export type CustomerListRow = z.infer<typeof CustomerListRowSchema>;

// ---------------- 查询 ----------------

export const CustomerListQuerySchema = PageQuerySchema.extend({
  keyword: searchKeyword(100),
  /** 状态筛选：缺省 = 全部（含停用，档案管理视角）；传 enabled 即「隐藏停用」 */
  status: customerStatusSchema.optional(),
});

export type CustomerListQuery = z.infer<typeof CustomerListQuerySchema>;

export const CustomerOptionsQuerySchema = z.object({
  keyword: searchKeyword(100),
  includeDisabled: z.boolean().optional(),
  selectedIds: idListField({
    max: 200,
    emptyMessage: '回填 id 不能为空',
    maxMessage: '回填 id 最多 200 个',
  }).optional(),
});

export type CustomerOptionsQuery = z.infer<typeof CustomerOptionsQuerySchema>;

// ---------------- 批量操作（列表多选 → 批量启停/删除，与品牌/商品批量同构） ----------------

/** 客户批量删除的选中 id 集合（上限同商品批量操作） */
// 用 idListField 而非手拼 id 数组（2026-11-04 商品域审查 F2 的同源修正）：批量入参是集合语义，
// 重复 id 会让 skipped 与审计把同一行说两遍，也会占掉「单次最多 200 个」的名额
export const CustomerBatchIdsSchema = z.object({
  ids: idListField({ max: 200, emptyMessage: '请先勾选客户', maxMessage: '单次最多 200 个客户' }),
});

export type CustomerBatchIdsDto = z.infer<typeof CustomerBatchIdsSchema>;

/** 客户批量启停（列表多选 → 启用/停用，商品批量启停同口径；停用=退出开单候选，历史单据不受影响） */
export const CustomerBatchStatusSchema = z.object({
  ids: idListField({ max: 200, emptyMessage: '请先勾选客户', maxMessage: '单次最多 200 个客户' }),
  status: customerStatusSchema,
});

export type CustomerBatchStatusDto = z.infer<typeof CustomerBatchStatusSchema>;

export const CustomerBatchDeleteResultSchema = BatchDeleteResultSchema;

export type CustomerBatchDeleteResult = BatchDeleteResult;

export const CustomerBatchStatusResultSchema = BatchStatusResultSchema;

export type CustomerBatchStatusResult = BatchStatusResult;

// ---------------- 保存 ----------------

export const CustomerSaveSchema = z.object({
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

export const CustomerIdSchema = z.object({ id: idField() });
export type CustomerIdDto = z.infer<typeof CustomerIdSchema>;

export const CustomerDeleteSchema = z.object({ id: idField(), version: versionField() });
export type CustomerDeleteDto = z.infer<typeof CustomerDeleteSchema>;

// ---------------- 客户随手建（开单发现客户未建档时顺手建） ----------------

export const CustomerEnsureSchema = z.object({
  name: customerNameSchema,
});

export type CustomerEnsureDto = z.infer<typeof CustomerEnsureSchema>;

export const CustomerEnsureResultSchema = z.object({
  id: idField(),
  name: z.string(),
  /** true = 本次新建（记日志"客户随手建"） */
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
    body: CustomerOptionsQuerySchema,
    response: z.object({ list: z.array(CustomerOptionSchema) }),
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
  /** 客户随手建（开单场景）：已存在（忽略大小写）直接返回；停用撞名拦截提示先启用 */
  customerEnsure: defineEndpoint('POST', '/customer/ensure', {
    body: CustomerEnsureSchema,
    response: CustomerEnsureResultSchema,
  }),
  customerBatchDelete: defineEndpoint('POST', '/customer/batch-delete', {
    body: CustomerBatchIdsSchema,
    response: CustomerBatchDeleteResultSchema,
  }),
  customerBatchStatus: defineEndpoint('POST', '/customer/batch-status', {
    body: CustomerBatchStatusSchema,
    response: CustomerBatchStatusResultSchema,
  }),
  customerDetail: defineEndpoint('POST', '/customer/detail', {
    body: CustomerIdSchema,
    response: CustomerDtoSchema,
  }),
};
