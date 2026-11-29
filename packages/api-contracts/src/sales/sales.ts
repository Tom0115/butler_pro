import { z } from 'zod';
import { defineEndpoint } from '../core/endpoint.js';
import { PageResultSchema } from '../core/pagination.js';
import { dateStringSchema, refineDateWindow } from '../core/date-field.js';
import { moneyDtoSchema, moneyInputSchema } from '../core/money-field.js';
import { SETTLEMENT, settlementSchema } from './settlement.js';
import { ORDER_ITEMS_MAX } from './constants.js';
import { nullableTextAreaField, nullableTextField } from '../core/text-field.js';
import { idField, nullableIdField, optionalIdField, versionField } from '../core/number-field.js';
import { TEXT_LIMITS } from '../core/text-limits.js';
import {
  SALE_DOC_STATUS,
  SalesIdSchema,
  type SalesIdDto,
  SalesDetailQuerySchema,
  type SalesDetailQueryDto,
  NamedRefDtoSchema,
  type NamedRefDto,
  saleDocStatusSchema,
  type SaleDocStatus,
} from './sales-common.js';
import { SaleItemDtoSchema, SaleItemInputSchema, type SaleItemDto, type SaleItemInput as SaleItemInputBase } from './sale-item.js';
import { salesDocListBaseQuerySchema } from './sales-query-base.js';

// 销售模块契约（REQUIREMENTS 3.2 / 5.2 / 规则 C 组）：开单即出库（C1 两态化）——提交 = 出库扣库存，一个时刻；结算分现结/赊账（settlement，见 settlement.ts）：销售只记应收金额，无实收/付款状态/支付方式字段，赊账进客户往来余额；明细改价不设下限（低于进货价软警示不拦截）；unit_price = 折后成交单价（不含税口径），discount_rate 百分比存档（100 = 无折扣）；整单优惠：discountAmount 让利额存档，totalAmount 为折后净额（应收口径），折前合计 = totalAmount + discountAmount，服务端钳制 0 ≤ 优惠 ≤ 折前价税合计；价税口径（价外税计入应收）：成交价为不含税单价，行级 taxRate 存档 + taxAmount = round2(amount × rate/100) 服务端算落库，应收 = totalAmount = Σ(金额 + 税额) − 优惠，税额合计 taxTotal 单头存档；系统不判断税率合法性、不自动加价——税率填几客户就多付几；开票记录（C8）单头仅一个开票标记（内部复用 invoice_type 列存储），状态推导不落库，与金额链解耦、标记零冲正，开票清单服务端组文本供复制发会计。

export const SALES_ORDER_STATUS = SALE_DOC_STATUS;
export type SalesOrderStatus = SaleDocStatus;

export const SALES_ORDER_STATUS_NAMES: Record<SalesOrderStatus, string> = {
  completed: '已出库',
  cancelled: '已作废',
};

// 开票记录（C8 开票参考）：一个布尔位——已开票/未开票，别无其他（发票号录入退役，老数据号码在 DB 封存不再暴露）；内部存储复用 invoice_type 列（none ↔ general，零迁移；历史有号单天然已开），与金额链解耦、标记零冲正
export const SALES_INVOICE_STATUSES = {
  NONE: 'none',
  INVOICED: 'invoiced',
} as const;

export type SalesInvoiceStatus = (typeof SALES_INVOICE_STATUSES)[keyof typeof SALES_INVOICE_STATUSES];

// 两组 wire 枚举各只此一份（裸字面量归位域常量；零外部消费故不导出）
const salesOrderStatusSchema = saleDocStatusSchema;
const salesInvoiceStatusSchema = z.enum([SALES_INVOICE_STATUSES.NONE, SALES_INVOICE_STATUSES.INVOICED]);

const amount = moneyInputSchema;

// ---------------- DTO ----------------

export const SalesOrderItemDtoSchema = SaleItemDtoSchema;
export type SalesOrderItemDto = SaleItemDto;

export const SalesOrderDtoSchema = z.object({
  id: idField(),
  orderNo: z.string(),
  customerId: idField().nullable(),
  customerName: z.string().nullable(), // null = 散客
  status: salesOrderStatusSchema,
  /** 应收 = Σ(金额 + 税额) − 优惠（价税合计口径；现结即实收口径，赊账计往来余额） */
  totalAmount: moneyDtoSchema(),
  /** 税额合计快照 = Σ行税额（折前）；折前价税合计 = totalAmount + discountAmount */
  taxTotal: moneyDtoSchema(),
  /** 整单优惠存档（0 = 无）；折前价税合计 = totalAmount + discountAmount */
  discountAmount: moneyDtoSchema(),
  /** 开票状态（推导不落库，2026-10-08 标记终版）：none 未开票 / invoiced 已开票 */
  invoiceStatus: salesInvoiceStatusSchema,
  // 结算方式（现结/赊账二分——赊账进客户往来余额等收款冲抵，现结当场两清不进余额）：标记是成交方式的事实，可编辑纠错，不随收款自动变化
  settlement: settlementSchema(),
  saleDate: z.string(),
  completedAt: z.string().nullable(),
  cancelReason: z.string().nullable(),
  remark: z.string().nullable(),
  /** 业务员（开单人署名，users.name；2026-10-12 称谓统一——UI 原「开单人」并轨） */
  creatorName: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  // 并发令牌：编辑/开票标记时原样回传，服务端 CAS 比较；与 updatedAt（展示用，秒级字符串）解耦——秒级时间戳做令牌会在同秒内失去区分力。
  version: versionField(),
  canEdit: z.boolean(),
  canCancel: z.boolean(),
  // 开票参考（仅详情返回，服务端 invoiceReference 派生不落库，前后端同源）：netAmount + taxAmount ≡ amountWithTax（≡ 应收）；无优惠 = 行快照直取，有优惠 = 优惠按行价税占比摊到行、行内倒挤（税基按净额，一分不差）
  invoiceSummary: z
    .object({
      netAmount: moneyDtoSchema(),
      taxAmount: moneyDtoSchema(),
      amountWithTax: moneyDtoSchema(),
    })
    .optional(),
  items: z.array(SalesOrderItemDtoSchema).optional(), // 仅详情返回（已知坑⑩）
});

export type SalesOrderDto = z.infer<typeof SalesOrderDtoSchema>;

// ---------------- 输入 ----------------

export const SalesListQuerySchema = refineDateWindow(
  salesDocListBaseQuerySchema().extend({
    status: salesOrderStatusSchema.optional(),
    creatorId: optionalIdField(),
    invoiceStatus: salesInvoiceStatusSchema.optional(),
  }),
  'dateFrom',
  'dateTo',
);
export type SalesListQuery = z.infer<typeof SalesListQuerySchema>;

/** 业务员选项（筛选用）：销售单创建者去重——数据来自单据本身，无需系统用户管理权限 */
export const SalesCreatorOptionsDtoSchema = NamedRefDtoSchema;
export type SalesCreatorOptionsDto = NamedRefDto;

export const SalesItemInputSchema = SaleItemInputSchema;
export type SalesItemInput = SaleItemInputBase;

export const SalesCreateSchema = z.object({
  customerId: nullableIdField().default(null), // null = 散客
  saleDate: dateStringSchema,
  remark: nullableTextAreaField('备注', TEXT_LIMITS.longRemark).default(null),
  items: z
    .array(SalesItemInputSchema)
    .min(1, '至少一条销售明细')
    .max(ORDER_ITEMS_MAX, `一单最多 ${ORDER_ITEMS_MAX} 行明细，请拆分成多单`),
  /** 整单优惠（抹零/砍价让利，0 = 无）；服务端钳制 0 ≤ 优惠 ≤ 折前价税合计，应收 = 折前价税合计 − 优惠 */
  discountAmount: amount('整单优惠必须是数字').default('0'),
  /** 结算方式（2026-10-13 资金往来回归，默认现结；散客服务端钳制现结——无主之债不设） */
  settlement: settlementSchema().default(SETTLEMENT.CASH),
});

export type SalesCreateDto = z.infer<typeof SalesCreateSchema>;

// 编辑：completed 自动冲正重出，乐观锁 = version CAS（B3）；文本字段 .optional() 是差量语义（坑 109）：undefined = 不改动、显式 null = 清空
export const SalesUpdateSchema = z.object({
  id: idField(),
  /** 省略 = 保持原客户；显式 null = 改为散客 */
  customerId: nullableIdField().optional(),
  saleDate: dateStringSchema,
  remark: nullableTextAreaField('备注', TEXT_LIMITS.longRemark).optional(),
  items: z
    .array(SalesItemInputSchema)
    .min(1, '至少一条销售明细')
    .max(ORDER_ITEMS_MAX, `一单最多 ${ORDER_ITEMS_MAX} 行明细，请拆分成多单`),
  /** 整单优惠（与 create 同口径：钳制 0 ≤ 优惠 ≤ 折前价税合计）；省略 = 保持原优惠，显式传入才改写 */
  discountAmount: amount('整单优惠必须是数字').optional(),
  /** 省略 = 保持原结算方式；显式传入才改写 */
  settlement: settlementSchema().optional(),
  /** 并发令牌：详情读到的 version 原样回传；不一致 = 单据已被他人修改 */
  expectedVersion: versionField({ minMessage: '缺少版本信息' }),
});
export type SalesUpdateDto = z.infer<typeof SalesUpdateSchema>;

// 作废（2026-10-08 定稿：原因录入退役，警告确认即执行；原因留操作日志不占字段语义）
export const SalesCancelSchema = z.object({
  id: idField(),
  cancelReason: nullableTextField('作废原因', 200).default(null),
});
export type SalesCancelDto = z.infer<typeof SalesCancelSchema>;

// 开票标记（C8 开票参考）：一个布尔位即全部——true 已开票 / false 未开票；轻量专径不动单据其余字段，与金额链解耦（改单不冲正、不重出）
export const SalesInvoiceUpdateSchema = z.object({
  id: idField(),
  invoiced: z.boolean(),
  expectedVersion: versionField({ minMessage: '缺少版本信息' }),
});
export type SalesInvoiceUpdateDto = z.infer<typeof SalesInvoiceUpdateSchema>;

export { SalesIdSchema, SalesDetailQuerySchema };
export type { SalesIdDto, SalesDetailQueryDto };

// ---------------- 最近成交价参考（开单单价格下拉，3.2，2026-09-24） ----------------

// 口径：仅 completed 单（cancelled 交易未发生不参与；两态化后无草稿态），取「该客户×该商品」最近一行明细（明细行倒序，同单多行取最后一行）；unit_price 是折后成交价（实付口径）；散客（customerId 空）前端不查；批量 ≤ 50 品、一次拉齐开单页全部行
export const SaleLastPriceQuerySchema = z.object({
  customerId: idField(),
  productIds: z
    .array(idField())
    .min(1, '请先选择商品')
    .max(50, '一次最多查询 50 个商品的最近成交价'),
});
export type SaleLastPriceQuery = z.infer<typeof SaleLastPriceQuerySchema>;

export const SaleLastPriceItemDtoSchema = z.object({
  productId: idField(),
  /** 折后成交单价（canonical 两位文本） */
  unitPrice: z.string(),
  /** 成交数量（canonical 两位文本——量大优惠场景下数量与价格共同构成参考） */
  qty: z.string(),
  /** 业务日期 YYYY-MM-DD（补录单日期可辨） */
  saleDate: z.string(),
  orderNo: z.string(),
});
export type SaleLastPriceItemDto = z.infer<typeof SaleLastPriceItemDtoSchema>;

export const salesContracts = {
  salesList: defineEndpoint('POST', '/sale/list', {
    body: SalesListQuerySchema,
    response: PageResultSchema(SalesOrderDtoSchema).extend({
      /** 表尾合计（当前筛选全量金额，非当前页） */
      totals: z.array(z.object({ label: z.string(), value: z.string() })).optional(),
    }),
  }),
  /** 业务员选项（筛选用）：销售单创建者去重 */
  salesCreatorOptions: defineEndpoint('POST', '/sale/creator-options', {
    response: z.object({ list: z.array(SalesCreatorOptionsDtoSchema) }),
  }),
  salesDetail: defineEndpoint('POST', '/sale/detail', {
    body: SalesDetailQuerySchema,
    response: SalesOrderDtoSchema,
  }),
  salesCreate: defineEndpoint('POST', '/sale/create', {
    body: SalesCreateSchema,
    response: SalesOrderDtoSchema,
  }),
  salesUpdate: defineEndpoint('POST', '/sale/update', {
    body: SalesUpdateSchema,
    response: SalesOrderDtoSchema,
  }),
  /** 作废（管理员）：整单回滚库存（reverse 流水） */
  salesCancel: defineEndpoint('POST', '/sale/cancel', {
    body: SalesCancelSchema,
    response: z.object({ success: z.literal(true) }),
  }),
  /** 开票补录（C8）：只改发票三字段，乐观锁防并发；作废单不可补录 */
  salesInvoiceUpdate: defineEndpoint('POST', '/sale/invoice-update', {
    body: SalesInvoiceUpdateSchema,
    response: SalesOrderDtoSchema,
  }),
  /** 最近成交价参考：客户×商品集 → 每品最近一次成交（详见 SaleLastPriceQuerySchema 头注释） */
  saleLastPrice: defineEndpoint('POST', '/sale/last-price', {
    body: SaleLastPriceQuerySchema,
    response: z.object({ list: z.array(SaleLastPriceItemDtoSchema) }),
  }),
};