import { z } from 'zod';
import { defineEndpoint, PageQuerySchema, PageResultSchema } from './core/endpoint.js';
import { signedMoneyDtoSchema } from './core/money.js';
import { nullableTextAreaField, nullableTextField, requiredTextField, searchKeyword } from './core/text-field.js';
import { countField, idField } from './core/number-field.js';

// ---------------------------------------------------------------------------
// 客户（REQUIREMENTS 3.1 / 5.7）：
// 名称唯一防重；删除保护：被销售单/退换货单引用 → FK 兜底。
// 无供应商半边（供应商不建档）。
// 列表行带欠款余额（赊账应收 − 退货 − 收款 − 收款优惠 + 期初欠款，全流水推导
// 零存储，见 fund.ts）+ 「有欠款」筛选。
// ---------------------------------------------------------------------------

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
  /** 欠款余额（2026-10-13 资金往来回归）：赊账应收 − 退货 − 收款，全流水推导零存储；
   *  可负（预收/多收）→ 带符号 DTO。仅列表返回（详情走 /fund/customer-ledger） */
  balance: signedMoneyDtoSchema().optional(),
});

export type CustomerDto = z.infer<typeof CustomerDtoSchema>;

export const CustomerListQuerySchema = PageQuerySchema.extend({
  keyword: searchKeyword(),
  /** 有欠款（2026-10-13 资金往来回归）：余额 > 0 的客户（催账清单一键拉出） */
  hasDebt: z.boolean().optional(),
  /** 状态筛选：开单候选下拉等"新引用"场景传 enabled；缺省 = 全部（含停用，档案管理视角） */
  status: customerStatusSchema.optional(),
});

export type CustomerListQuery = z.infer<typeof CustomerListQuerySchema>;

/** 客户批量删除的选中 id 集合（上限同商品批量操作） */
export const CustomerBatchIdsSchema = z.object({
  ids: z.array(idField()).min(1, '请先勾选客户').max(200, '单次最多 200 个客户'),
});

export type CustomerBatchIdsDto = z.infer<typeof CustomerBatchIdsSchema>;

/** 客户批量启停（列表多选 → 启用/停用，商品批量启停同口径；停用=退出开单候选，历史单据不受影响） */
export const CustomerBatchStatusSchema = z.object({
  ids: z.array(idField()).min(1, '请先勾选客户').max(200, '单次最多 200 个客户'),
  status: customerStatusSchema,
});

export type CustomerBatchStatusDto = z.infer<typeof CustomerBatchStatusSchema>;

export const CustomerBatchDeleteResultSchema = z.object({
  deleted: countField('删除行数'),
  skipped: z.array(
    z.object({
      id: idField(),
      name: z.string(),
      reason: z.string(),
    }),
  ),
});

export type CustomerBatchDeleteResult = z.infer<typeof CustomerBatchDeleteResultSchema>;

export const CustomerSaveSchema = z.object({
  name: requiredTextField('客户名称', 100),
  contact: nullableTextField('联系人', 50).default(null),
  phone: nullableTextField('电话', 20).default(null),
  address: nullableTextField('地址', 200).default(null),
  email: nullableTextField('邮箱', 100).default(null),
  wechat: nullableTextField('微信号', 50).default(null),
  taxNo: nullableTextField('税号', 50).default(null),
  bankName: nullableTextField('开户行', 100).default(null),
  bankAccount: nullableTextField('银行账号', 50).default(null),
  remark: nullableTextAreaField('备注', 200).default(null),
  /** 仅编辑有效（undefined = 不改动，启停走列表行内开关）；新建恒为启用 */
  status: customerStatusSchema.optional(),
});

export type CustomerSaveDto = z.infer<typeof CustomerSaveSchema>;

export const CustomerIdSchema = z.object({ id: idField() });
export type CustomerIdDto = z.infer<typeof CustomerIdSchema>;

// 编辑 = 保存 + 必填 id（2026-10-29）：此前控制器内联 `CustomerSaveSchema.extend({ id: … })`，
// 而 service 签名又单列一个 id 参数——同一份请求体字段被抄成两个来源。契约单源后前端也能直接用。
export const CustomerUpdateSchema = CustomerSaveSchema.extend({ id: idField() });
export type CustomerUpdateDto = z.infer<typeof CustomerUpdateSchema>;

// ---------------- 客户 360 视图（2026-09-24，客户域增强②） ----------------

// 纯销售侧推导：保留成交统计与近期单据；余额/账龄归资金域 fund 端点
export const CustomerStatsSchema = z.object({
  /** 累计成交（仅 completed）：count/金额/最近成交业务日期（null = 从未成交——流失判断锚点） */
  orderCount: countField('订单数'),
  totalAmount: z.string(),
  lastSaleDate: z.string().nullable(),
  /** 近期单据（completed，作废除外；按 id 倒序取 8 张）——发现入口在客户画像、
   *  操作终点在销售列表（id 供跳转），与商品详情抽屉同构 */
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
    response: PageResultSchema(CustomerDtoSchema).extend({
      /** 表尾合计（当前筛选全量，非当前页）：欠款合计（净额可负=预收），前端 summary 透传 */
      totals: z.array(z.object({ label: z.string(), value: z.string() })).optional(),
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
    body: CustomerIdSchema,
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
    response: z.object({ updated: countField('更新行数') }),
  }),
  customerDetail: defineEndpoint('POST', '/customer/detail', {
    body: CustomerIdSchema,
    response: CustomerDtoSchema,
  }),
};
