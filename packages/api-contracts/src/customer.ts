import { z } from 'zod';
import { defineEndpoint, PageQuerySchema, PageResultSchema } from './core/endpoint.js';
import { nullableTextAreaField, nullableTextField, nullableTightTextField, requiredTextField, searchKeyword } from './core/text-field.js';
import { countField, idField, idListField, versionField } from './core/number-field.js';
import {
  ArchiveBatchDeleteResultSchema,
  ArchiveBatchStatusResultSchema,
  type ArchiveBatchDeleteResult,
  type ArchiveBatchStatusResult,
} from './master-data/archive.js';

// 客户（REQUIREMENTS 3.1 / 5.7）：名称唯一防重，删除保护由 FK 兜底（被销售单/退货单引用即拒）；无供应商半边（供应商不建档）。

// ---------------- 客户 ----------------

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

export const CustomerListQuerySchema = PageQuerySchema.extend({
  keyword: searchKeyword(),
  /** 状态筛选：开单候选下拉等"新引用"场景传 enabled；缺省 = 全部（含停用，档案管理视角） */
  status: customerStatusSchema.optional(),
  /**
   * 检索范围：manage=列表管理，名称/联系人/电话/备注（召回优先，缺省）；
   * picker=开单候选，名称/联系人/电话（精度优先，不搜备注以免噪声）
   */
  searchScope: z.enum(['manage', 'picker']).optional(),
});

export type CustomerListQuery = z.infer<typeof CustomerListQuerySchema>;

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

export const CustomerBatchDeleteResultSchema = ArchiveBatchDeleteResultSchema;

export type CustomerBatchDeleteResult = ArchiveBatchDeleteResult;

export const CustomerBatchStatusResultSchema = ArchiveBatchStatusResultSchema;

export type CustomerBatchStatusResult = ArchiveBatchStatusResult;

export const CustomerSaveSchema = z.object({
  name: requiredTextField('客户名称', 100),
  contact: nullableTextField('联系人', 50).optional(),
  phone: nullableTightTextField('电话', 20).optional(),
  address: nullableTextField('地址', 200).optional(),
  email: nullableTightTextField('邮箱', 100).optional(),
  wechat: nullableTightTextField('微信号', 50).optional(),
  taxNo: nullableTightTextField('税号', 50).optional(),
  bankName: nullableTextField('开户行', 100).optional(),
  bankAccount: nullableTightTextField('银行账号', 50).optional(),
  remark: nullableTextAreaField('备注', 200).optional(),
});

export type CustomerSaveDto = z.infer<typeof CustomerSaveSchema>;

export const CustomerIdSchema = z.object({ id: idField() });
export type CustomerIdDto = z.infer<typeof CustomerIdSchema>;

export const CustomerDeleteSchema = z.object({ id: idField(), version: versionField() });
export type CustomerDeleteDto = z.infer<typeof CustomerDeleteSchema>;

const CUSTOMER_UPDATE_FIELDS = [
  'name',
  'contact',
  'phone',
  'address',
  'email',
  'wechat',
  'taxNo',
  'bankName',
  'bankAccount',
  'remark',
  'status',
] as const;

export const CustomerUpdateSchema = CustomerSaveSchema.extend({
  name: requiredTextField('客户名称', 100).optional(),
  id: idField(),
  status: customerStatusSchema.optional(),
  version: versionField(),
}).refine((v) => CUSTOMER_UPDATE_FIELDS.some((k) => v[k] !== undefined), {
  message: '至少要提交一个要改动的字段',
  path: ['name'],
});
export type CustomerUpdateDto = z.infer<typeof CustomerUpdateSchema>;

// ---------------- 客户 360 视图（2026-09-24，客户域增强②） ----------------

// 纯销售侧推导：保留成交统计与近期单据。
export const CustomerStatsSchema = z.object({
  /** 累计成交（仅 completed）：count/金额/最近成交业务日期（null = 从未成交——流失判断锚点） */
  orderCount: countField('订单数'),
  totalAmount: z.string(),
  lastSaleDate: z.string().nullable(),
  // 近期单据（completed，作废除外；按 id 倒序取 8 张）——发现入口在客户画像、操作终点在销售列表（id 供跳转），与商品详情抽屉同构
  recentOrders: z.array(
    z.object({
      id: idField(),
      orderNo: z.string(),
      saleDate: z.string(),
      totalAmount: z.string(),
      status: z.enum(['pending', 'completed']),
    }),
  ),
});

export type CustomerStatsDto = z.infer<typeof CustomerStatsSchema>;

// ---------------- 客户随手建（2026-09-24，客户域增强④；开单发现客户未建档时顺手建，与品牌 ensure 同构） ----------------

export const CustomerEnsureSchema = z.object({
  name: requiredTextField('客户名称', 100),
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
    response: PageResultSchema(CustomerDtoSchema),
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
  /** 客户 360 视图：成交统计/近期单据（口径见 CustomerStatsSchema 头注释） */
  customerStats: defineEndpoint('POST', '/customer/stats', {
    body: CustomerIdSchema,
    response: CustomerStatsSchema,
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
