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

// ---------------- 客户 360 视图（2026-09-24，客户域增强②） ----------------

// 账龄口径：completed 销售单按业务日期+id 序，收款 FIFO 冲抵（现结直冲单号 + 通用队列，
// 与 E5 付款状态重算同构）；每单未收 = total − paid，退货按时间序先冲最老未收单（保持
// Σ段 = 余额自洽）；期初欠款（>0）并入 90+ 段（历史遗留必然最老）。段边界按 saleDate 距今天数
export const CustomerAgingSchema = z.object({
  /** 当前应收余额（期初 + Σ销售(含换出) − Σ退回 − Σ收款，E1 实时推导） */
  balance: signedMoneyDtoSchema(),
  within30: signedMoneyDtoSchema(),
  d31to60: signedMoneyDtoSchema(),
  d61to90: signedMoneyDtoSchema(),
  over90: signedMoneyDtoSchema(),
});

export type CustomerAgingDto = z.infer<typeof CustomerAgingSchema>;

export const CustomerStatsSchema = z.object({
  aging: CustomerAgingSchema,
  /** 累计成交（仅 completed）：count/金额/最近成交业务日期（null = 从未成交——流失判断锚点） */
  orderCount: z.number().int(),
  totalAmount: z.string(),
  lastSaleDate: z.string().nullable(),
  /** 近期单据（completed + pending，作废除外；按 id 倒序取 8 张）——发现入口在客户画像、
   *  操作终点在销售列表（id 供跳转），与商品详情抽屉同构 */
  recentOrders: z.array(
    z.object({
      id: z.number().int(),
      orderNo: z.string(),
      saleDate: z.string(),
      totalAmount: z.string(),
      status: z.enum(['pending', 'completed']),
    }),
  ),
});

export type CustomerStatsDto = z.infer<typeof CustomerStatsSchema>;

// ---------------- 客户对账单（2026-09-24，客户域增强③） ----------------

// 对账口径与往来下钻同源（同一份条目构造）：期初（窗口前滚动余额）→ 窗口内逐笔（含滚动
// 余额）→ 期末（= 当前全量余额）；时间窗为业务日期闭区间（saleDate 口径，坑⑪）
export const CustomerStatementQuerySchema = z.object({
  id: z.number().int(),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'startDate 须为 YYYY-MM-DD'),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'endDate 须为 YYYY-MM-DD'),
});

export type CustomerStatementQuery = z.infer<typeof CustomerStatementQuerySchema>;

export const CustomerStatementRowSchema = z.object({
  date: z.string(),
  kind: z.string(),
  refNo: z.string().nullable(),
  increase: z.string(),
  decrease: z.string(),
  balance: z.string(),
});

export const CustomerStatementResultSchema = z.object({
  /** 档案快照（打印页头） */
  customer: z.object({ id: z.number().int(), name: z.string(), phone: z.string().nullable() }),
  openingBalance: z.string(),
  closingBalance: z.string(),
  entries: z.array(CustomerStatementRowSchema),
  totals: z.object({
    sales: z.string(),
    returned: z.string(),
    exchanged: z.string(),
    received: z.string(),
  }),
});

export type CustomerStatementResult = z.infer<typeof CustomerStatementResultSchema>;

// ---------------- 客户随手建（2026-09-24，客户域增强④；开单发现客户未建档时顺手建，与品牌 ensure 同构） ----------------

export const CustomerEnsureSchema = z.object({
  name: z.string().trim().min(1, '请输入客户名称').max(100),
});

export type CustomerEnsureDto = z.infer<typeof CustomerEnsureSchema>;

export const CustomerEnsureResultSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  /** true = 本次新建（记日志"客户随手建"） */
  created: z.boolean(),
});

export type CustomerEnsureResult = z.infer<typeof CustomerEnsureResultSchema>;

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
  /** 客户 360 视图：账龄/累计成交/近期单据（口径见 CustomerAgingSchema 头注释） */
  customerStats: defineEndpoint('POST', '/partner/customer/stats', {
    body: CustomerIdSchema,
    response: CustomerStatsSchema,
  }),
  /** 客户对账单：期初→窗口内逐笔→期末（打印/对账口径与下钻同源） */
  customerStatement: defineEndpoint('POST', '/partner/customer/statement', {
    body: CustomerStatementQuerySchema,
    response: CustomerStatementResultSchema,
  }),
  /** 客户随手建（开单场景）：已存在（忽略大小写）直接返回；停用撞名拦截提示先启用 */
  customerEnsure: defineEndpoint('POST', '/partner/customer/ensure', {
    body: CustomerEnsureSchema,
    response: CustomerEnsureResultSchema,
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
