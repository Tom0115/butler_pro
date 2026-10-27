import { z } from 'zod';
import { dateString, defineEndpoint, PageQuerySchema, PageResultSchema, refineDateWindow } from './core/endpoint.js';
import {
  discountRateSchema,
  moneyDtoSchema,
  moneySchema,
  taxRateSchema,
  DEFAULT_TAX_RATE,
} from './core/money.js';
import { settlementSchema } from './fund.js';
import { ORDER_ITEMS_MAX } from './core/constants.js';
import { nameField, nullableTextField, searchKeyword } from './core/text-field.js';

// ---------------------------------------------------------------------------
// 销售模块契约（REQUIREMENTS 3.2 / 5.2 / 规则 C 组）
// 开单即出库（C1 两态化）：提交 = 出库扣库存，一个时刻。
// 结算分现结/赊账（settlement，见 fund.ts）：销售只记应收金额，无实收/付款状态/
// 支付方式字段；赊账进客户往来余额。明细改价不设下限（低于进货价软警示不拦截）。
// unit_price = 折后成交单价（不含税口径）；discount_rate 百分比存档（100 = 无折扣）。
// 整单优惠（2026-09-25）：discountAmount 让利额存档，totalAmount 为折后净额（应收口径），
// 折前合计 = totalAmount + discountAmount；服务端钳制 0 ≤ 优惠 ≤ 折前价税合计。
// 价税口径（2026-09-26 价外税计入应收）：成交价为不含税单价，行级 taxRate 存档 +
// taxAmount = round2(amount × rate/100) 服务端算落库；应收 = totalAmount =
// Σ(金额 + 税额) − 优惠；税额合计 taxTotal 单头存档。
// 系统不判断税率合法性、不自动加价——税率填几客户就多付几。
// 开票记录（C8 开票参考）：单头仅一个开票标记（内部复用
// invoice_type 列存储）；状态推导不落库；与金额链解耦，标记零冲正；开票清单服务端组文本供复制发会计。
// ---------------------------------------------------------------------------

export const SALES_ORDER_STATUS = {
  PENDING: 'pending',
  COMPLETED: 'completed',
  CANCELLED: 'cancelled',
} as const;

export type SalesOrderStatus = (typeof SALES_ORDER_STATUS)[keyof typeof SALES_ORDER_STATUS];

export const SALES_ORDER_STATUS_NAMES: Record<SalesOrderStatus, string> = {
  pending: '待出库',
  completed: '已出库',
  cancelled: '已作废',
};

// 开票记录（C8 开票参考）：一个布尔位——已开票/未开票，
// 别无其他（发票号录入退役，老数据号码在 DB 封存不再暴露）。内部存储复用 invoice_type
// 列（none ↔ general，零迁移；历史有号单天然已开）；与金额链解耦，标记零冲正
export const SALES_INVOICE_STATUSES = {
  NONE: 'none',
  INVOICED: 'invoiced',
} as const;

export type SalesInvoiceStatus = (typeof SALES_INVOICE_STATUSES)[keyof typeof SALES_INVOICE_STATUSES];

// 两组 wire 枚举各只此一份（裸字面量归位域常量；零外部消费故不导出）
const salesOrderStatusSchema = z.enum([
  SALES_ORDER_STATUS.PENDING,
  SALES_ORDER_STATUS.COMPLETED,
  SALES_ORDER_STATUS.CANCELLED,
]);
const salesInvoiceStatusSchema = z.enum([SALES_INVOICE_STATUSES.NONE, SALES_INVOICE_STATUSES.INVOICED]);

const amount = moneySchema;

// ---------------- DTO ----------------

export const SalesOrderItemDtoSchema = z.object({
  id: z.number(),
  /** null = 自定义行（非库存商品，手打名称，不出库不扣库存） */
  productId: z.number().nullable(),
  productName: z.string(),
  productCode: z.string().nullable(), // 自定义行为 null
  /** 品牌名快照（2026-10-06：行创建时点定格；存量历史行回退当前档案值） */
  brand: z.string().nullable(),
  /** 规格型号快照（自定义行手输值；存量历史行回退当前档案值） */
  spec: z.string().nullable(),
  unitName: z.string().nullable(),
  qty: moneyDtoSchema(),
  /** 档案售价快照（行创建时点商品 sale_price，服务端写入；null = 自定义行/存量历史行） */
  listPrice: moneyDtoSchema().nullable(),
  unitPrice: moneyDtoSchema(), // 折后成交价（不含税口径）
  discountRate: z.number(),
  amount: moneyDtoSchema(),
  /** 行级税率存档（0 = 不加收）；价外税，税额计入应收 */
  taxRate: z.number(),
  /** 行税额快照 = round2(amount × taxRate/100)，服务端算落库（计算收口，前端不传） */
  taxAmount: moneyDtoSchema(),
  remark: z.string().nullable(),
});

export type SalesOrderItemDto = z.infer<typeof SalesOrderItemDtoSchema>;

export const SalesOrderDtoSchema = z.object({
  id: z.number(),
  orderNo: z.string(),
  customerId: z.number().nullable(),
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
  /** 结算方式（2026-10-13 资金往来回归：现结/赊账二分——赊账进客户往来余额等收款
   *  冲抵，现结当场两清不进余额。标记是成交方式的事实，可编辑纠错，不随收款自动变化） */
  settlement: settlementSchema(),
  saleDate: z.string(),
  completedAt: z.string().nullable(),
  cancelReason: z.string().nullable(),
  remark: z.string().nullable(),
  /** 送货单打印状态（2026-10-07）：打印动作回写 true——C-Lodop 成功与降级开打印页均记
   *  （浏览器打印无回执，按意图口径）；编辑重出复位 false（内容变更需重打）；作废单不可标记 */
  printed: z.boolean(),
  /** 业务员（开单人署名，users.name；2026-10-12 称谓统一——UI 原「开单人」并轨） */
  creatorName: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  /** 并发令牌（2026-10-21）：编辑/开票标记时原样回传，服务端 CAS 比较。
   *  与 updatedAt（展示用，秒级字符串）解耦——秒级时间戳做令牌会在同秒内失去区分力。 */
  version: z.number().int(),
  canEdit: z.boolean(),
  canCancel: z.boolean(),
  /** 已退数量（退货单聚合，C6："已退 X 件"；仅详情返回） */
  returnedQty: moneyDtoSchema().optional(),
  /** 开票参考（仅详情返回，服务端 invoiceReference 派生不落库，前后端同源）：
   *  netAmount + taxAmount ≡ amountWithTax（≡ 应收）；无优惠 = 行快照直取，
   *  有优惠 = 优惠按行价税占比摊到行、行内倒挤（税基按净额，一分不差） */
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
  PageQuerySchema.extend({
    status: salesOrderStatusSchema.optional(),
    /** 全文检索（2026-10-08 定稿：融合商品维度——原 单号/客户/发票号 keyword 与 商品
     *  productKeyword 双框并一，用户记忆不按维度组织）：空格分词多词 AND，每词命中 =
     *  单头（单号/客户名/发票号 contains）或任意明细行（行级/档案 search_text，含拼音）
     *  ——同单全词满足（跨词可跨行，"客户名 商品"交叉检索自然成立） */
    keyword: searchKeyword(),
    /** 销售日期窗口（YYYY-MM-DD 闭区间；空 = 不限）——按月对账拉清单 */
    dateFrom: dateString.optional(),
    dateTo: dateString.optional(),
    /** 隐藏已作废单据（未指定 status 时生效） */
    hideCancelled: z.boolean().optional(),
    /** 客户（精确；null = 不限含散客单） */
    customerId: z.number().int().optional(),
    /** 业务员（轻端点 /sale/creator-options 出选项；2026-10-12 称谓统一——原「开单人」并轨） */
    creatorId: z.number().int().optional(),
    /** 按开票状态筛（两态：已开 = 有号） */
    invoiceStatus: salesInvoiceStatusSchema.optional(),
    /** 按打印状态筛（送货单"未打印"清单，2026-10-07） */
    printed: z.boolean().optional(),
  }),
  'dateFrom',
  'dateTo',
);
export type SalesListQuery = z.infer<typeof SalesListQuerySchema>;

/** 业务员选项（筛选用）：销售单创建者去重——数据来自单据本身，无需系统用户管理权限 */
export const SalesCreatorOptionsDtoSchema = z.object({
  id: z.number(),
  name: z.string(),
});
export type SalesCreatorOptionsDto = z.infer<typeof SalesCreatorOptionsDtoSchema>;

export const SalesItemInputSchema = z.object({
  /** null = 自定义行（非库存商品，如从同行拿货代卖：手打名称、不出库不扣库存） */
  productId: z.number().int().nullable().default(null),
  /** 自定义行名称（productId 为空时必填，服务端校验） */
  name: nullableTextField('名称', 100).default(null),
  qty: amount('数量必须是数字').refine((v) => Number(v) > 0, '数量须大于 0'),
  /** 折后成交单价 */
  unitPrice: amount('单价必须是数字'),
  /** 自定义行单位（可选，如 个/台/米；标准行由商品档案带出，此字段忽略） */
  unit: nullableTextField('单位', 20).default(null),
  /** 自定义行规格型号（可选；标准行忽略此字段——服务端从商品档案定格快照） */
  spec: nullableTextField('规格', 50).default(null),
  /** 折扣率存档（100 = 无折扣），0.01–100 */
  discountRate: discountRateSchema().default(100),
  /** 行级税率（自由输入 0–100 两位小数，默认 0 = 不加收；常用候选见 TAX_RATE_OPTIONS）；价外税计入应收——填几客户多付几；退回行由原单行继承 */
  taxRate: taxRateSchema().default(DEFAULT_TAX_RATE),
  remark: nullableTextField('备注', 200).default(null),
});
export type SalesItemInput = z.infer<typeof SalesItemInputSchema>;

export const SalesCreateSchema = z.object({
  customerId: z.number().int().nullable().default(null), // null = 散客
  saleDate: dateString,
  remark: nullableTextField('备注', 500).default(null),
  items: z
    .array(SalesItemInputSchema)
    .min(1, '至少一条销售明细')
    .max(ORDER_ITEMS_MAX, `一单最多 ${ORDER_ITEMS_MAX} 行明细，请拆分成多单`),
  /** 整单优惠（抹零/砍价让利，0 = 无）；服务端钳制 0 ≤ 优惠 ≤ 折前价税合计，应收 = 折前价税合计 − 优惠 */
  discountAmount: amount('整单优惠必须是数字').default('0'),
  /** 结算方式（2026-10-13 资金往来回归，默认现结；散客服务端钳制现结——无主之债不设） */
  settlement: settlementSchema().default('cash'),
});

export type SalesCreateDto = z.infer<typeof SalesCreateSchema>;

// ---------------- 挂单（2026-10-16）：未提交开单现场的共享暂存 ----------------
// 挂单是购物车不是单据：无单号、不占库存、不记应收，独立于 sales_orders 两态模型。
// 共享池 sale.pos 全员可见（老板挂、员工取），上限 20 张服务端拒挂；取回提交那一刻
// 才走创建流程出库记账。快照含档案价（listPrice 折扣基准）等行展示字段。

export const SaleHoldItemSchema = z.object({
  productId: z.number().int().nullable().default(null),
  name: nullableTextField('名称', 100).default(null),
  code: z.string().max(32).nullable().default(null),
  brand: z.string().max(50).nullable().default(null),
  spec: nullableTextField('规格', 50).default(null),
  unit: nullableTextField('单位', 20).default(null),
  /** 档案售价快照（折扣基准），null = 未定 */
  listPrice: z.string().nullable().default(null),
  /** 档案售价/进货价快照（单价格下拉参考行数据源），可空 */
  salePrice: z.string().nullable().default(null),
  purchasePrice: z.string().nullable().default(null),
  qty: amount('数量必须是数字'),
  unitPrice: amount('单价必须是数字'),
  discountRate: discountRateSchema().default(100),
  taxRate: taxRateSchema().default(DEFAULT_TAX_RATE),
  remark: nullableTextField('备注', 200).default(null),
});
export type SaleHoldItemDto = z.infer<typeof SaleHoldItemSchema>;

export const SaleHoldSaveSchema = z.object({
  /** 传 id = 更新该挂单（取回后重挂回原槽），缺省 = 新挂一张 */
  id: z.number().int().optional(),
  name: nameField('挂单', 60),
  customerId: z.number().int().nullable().default(null),
  saleDate: dateString,
  remark: nullableTextField('备注', 500).default(null),
  items: z
    .array(SaleHoldItemSchema)
    .min(1, '至少一条销售明细')
    .max(ORDER_ITEMS_MAX, `一单最多 ${ORDER_ITEMS_MAX} 行明细，请拆分成多单`),
  discountAmount: amount('整单优惠必须是数字').default('0'),
  settlement: settlementSchema().default('cash'),
});
export type SaleHoldSaveDto = z.infer<typeof SaleHoldSaveSchema>;

/** 挂单完整行（list/take 共用）：Save 全字段 + 元数据 */
export const SaleHoldDetailSchema = SaleHoldSaveSchema.extend({
  id: z.number().int(),
  amountText: z.string(),
  /** 客户名（快照 customerId 反查；null = 散客），抽屉卡片展示 */
  customerName: z.string(),
  creatorName: z.string(),
  createdAt: z.string(),
});
export type SaleHoldDetailDto = z.infer<typeof SaleHoldDetailSchema>;

export const SaleHoldRowSchema = SaleHoldDetailSchema;
export type SaleHoldRowDto = z.infer<typeof SaleHoldRowSchema>;

export const SaleHoldIdSchema = z.object({ id: z.number().int() });
export type SaleHoldIdDto = z.infer<typeof SaleHoldIdSchema>;

/** 编辑：completed 自动冲正重出。乐观锁 = version CAS（B3）。
 *  文本字段 .optional() = 差量语义（坑 109）：undefined = 不改动、显式 null = 清空。 */
export const SalesUpdateSchema = z.object({
  id: z.number().int(),
  customerId: z.number().int().nullable().default(null),
  saleDate: dateString,
  remark: nullableTextField('备注', 500).optional(),
  items: z
    .array(SalesItemInputSchema)
    .min(1, '至少一条销售明细')
    .max(ORDER_ITEMS_MAX, `一单最多 ${ORDER_ITEMS_MAX} 行明细，请拆分成多单`),
  /** 整单优惠（与 create 同口径：钳制 0 ≤ 优惠 ≤ 折前价税合计） */
  discountAmount: amount('整单优惠必须是数字').default('0'),
  settlement: settlementSchema().default('cash'),
  /** 并发令牌：详情读到的 version 原样回传；不一致 = 单据已被他人修改 */
  expectedVersion: z.number().int().min(0, '缺少版本信息'),
});
export type SalesUpdateDto = z.infer<typeof SalesUpdateSchema>;

// 作废（2026-10-08 定稿：原因录入退役，警告确认即执行；原因留操作日志不占字段语义）
export const SalesCancelSchema = z.object({
  id: z.number().int(),
  cancelReason: nullableTextField('作废原因', 200).default(null),
});
export type SalesCancelDto = z.infer<typeof SalesCancelSchema>;

// 开票标记（C8 开票参考）：一个布尔位即全部——true 已开票 / false 未开票。
// 轻量专径不动单据其余字段（与金额链解耦，改单不冲正不重出）
export const SalesInvoiceUpdateSchema = z.object({
  id: z.number().int(),
  invoiced: z.boolean(),
  expectedVersion: z.number().int().min(0, '缺少版本信息'),
});
export type SalesInvoiceUpdateDto = z.infer<typeof SalesInvoiceUpdateSchema>;

export const SalesIdSchema = z.object({ id: z.number().int() });
export type SalesIdDto = z.infer<typeof SalesIdSchema>;

// ---------------- 最近成交价参考（开单单价格下拉，3.2，2026-09-24） ----------------

// 口径：仅 completed 单（cancelled 交易未发生不参与；两态化后无草稿态）；取"该客户×该商品"
// 最近一行明细（明细行倒序，同单多行取最后一行）；unit_price 为折后成交价（实付口径）。
// 散客（customerId 空）前端不查；批量 ≤ 50 品一次拉齐开单页全部行
export const SaleLastPriceQuerySchema = z.object({
  customerId: z.number().int(),
  productIds: z
    .array(z.number().int())
    .min(1, '请先选择商品')
    .max(50, '一次最多查询 50 个商品的最近成交价'),
});
export type SaleLastPriceQuery = z.infer<typeof SaleLastPriceQuerySchema>;

export const SaleLastPriceItemSchema = z.object({
  productId: z.number().int(),
  /** 折后成交单价（canonical 两位文本） */
  unitPrice: z.string(),
  /** 成交数量（canonical 两位文本——量大优惠场景下数量与价格共同构成参考） */
  qty: z.string(),
  /** 业务日期 YYYY-MM-DD（补录单日期可辨） */
  saleDate: z.string(),
  orderNo: z.string(),
});
export type SaleLastPriceItem = z.infer<typeof SaleLastPriceItemSchema>;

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
    body: SalesIdSchema,
    response: SalesOrderDtoSchema,
  }),
  salesCreate: defineEndpoint('POST', '/sale/create', {
    body: SalesCreateSchema,
    response: SalesOrderDtoSchema,
  }),
  /** 挂单四径（2026-10-16）：共享池，权限 sale.pos；创建上限 20 张服务端拒挂 */
  saleHoldCreate: defineEndpoint('POST', '/sale/hold/create', {
    body: SaleHoldSaveSchema,
    response: z.object({ id: z.number().int() }),
  }),
  saleHoldList: defineEndpoint('POST', '/sale/hold/list', {
    response: z.object({ list: z.array(SaleHoldRowSchema) }),
  }),
  /** 取单 = 原子消费：删除并返回快照（2026-10-16 定稿取单即消费，badge 立减）；
   *  并发取单先到先得，后者报 ORDER_HOLD_GONE */
  saleHoldTake: defineEndpoint('POST', '/sale/hold/take', {
    body: SaleHoldIdSchema,
    response: SaleHoldDetailSchema,
  }),
  saleHoldDelete: defineEndpoint('POST', '/sale/hold/delete', {
    body: SaleHoldIdSchema,
    response: z.object({ success: z.literal(true) }),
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
  /** 开票清单（C8）：服务端组好的交接文本（明细行净额折算 + 抬头四要素 + 合计核对），前端复制发会计 */
  salesInvoiceSheet: defineEndpoint('POST', '/sale/invoice-sheet', {
    body: SalesIdSchema,
    response: z.object({ text: z.string() }),
  }),
  /** 最近成交价参考：客户×商品集 → 每品最近一次成交（详见 SaleLastPriceQuerySchema 头注释） */
  saleLastPrice: defineEndpoint('POST', '/sale/last-price', {
    body: SaleLastPriceQuerySchema,
    response: z.object({ list: z.array(SaleLastPriceItemSchema) }),
  }),
  /** 标记已打印（2026-10-07）：打印动作回写；幂等（重复标记恒 true）；已作废单不可标记 */
  salesMarkPrinted: defineEndpoint('POST', '/sale/mark-printed', {
    body: SalesIdSchema,
    response: SalesOrderDtoSchema,
  }),
};

// ---------------------------------------------------------------------------
// 销售退货（3.2 / 5.2 / C5；2026-10-10 灵活退货模型定稿）：退货单是完全独立单据，
// 原单关联纯辅助（带数快捷方式，带出后行可删可改可增）——原售/已退余量不再是硬拦截，
// 超出时服务端返回 RETURN_QTY_EXCEEDED 业务码、前端确认后带 confirmOverReturn 重提，
// 放行 + 操作日志留痕"超额退货"（库存/钱两条守恒律不依赖原单：退了就是事实，账跟着
// 事实走）。明细支持自定义行（productId 空 + 手打名称）：只退钱、不产生库存流水，
// 与销售自定义行对称。无单退货不再限管理员（sale.pos 即开）。
// 单事务：标准行回库存（sale_return 流水）。原单不改状态；原单已作废仍硬拦（无业务语义）。
// 金额口径（价税合计，2026-09-26）：退款金额 = Σ行(金额 + 税额)——客户付过税，
// 退回一并退；退回行税率继承原销售行（手选/自定义行默认 0）。
// ---------------------------------------------------------------------------

export const SaleReturnItemDtoSchema = z.object({
  id: z.number(),
  /** null = 自定义行（非库存商品，只退钱不动库存） */
  productId: z.number().nullable(),
  /** 行名称（标准行快照优先，存量空快照回退当前档案值——服务端解析后输出；自定义行手打名称） */
  productName: z.string(),
  productCode: z.string().nullable(),
  brand: z.string().nullable(),
  spec: z.string().nullable(),
  unitName: z.string().nullable(),
  qty: moneyDtoSchema(),
  /** 折后退回单价（= 面价 × 折扣率，最终退回口径；canonical 两位文本） */
  unitPrice: moneyDtoSchema(),
  /** 折扣率存档（0.01–100，默认 100 = 无折扣；计算器结构对齐销售明细） */
  discountRate: z.number(),
  /** 行不含税金额 = round2(qty × unitPrice) */
  amount: moneyDtoSchema(),
  /** 行级税率（从原销售行继承；0 = 不加收） */
  taxRate: z.number(),
  /** 行税额快照 = round2(amount × taxRate/100)，服务端算落库 */
  taxAmount: moneyDtoSchema(),
  /** 行备注（对齐销售明细行备注，可空） */
  remark: z.string().nullable(),
});

export type SaleReturnItemDto = z.infer<typeof SaleReturnItemDtoSchema>;

export const SaleReturnDtoSchema = z.object({
  id: z.number(),
  returnNo: z.string(),
  salesOrderId: z.number().nullable(),
  salesOrderNo: z.string().nullable(),
  customerId: z.number().nullable(),
  customerName: z.string().nullable(),
  status: z.enum(['completed', 'cancelled']),
  /** 退款金额合计 = Σ行(金额 + 税额)，价税合计口径（收退款在系统外完成，系统只记金额） */
  returnAmount: moneyDtoSchema(),
  /** 退货日期（业务日期可补录，2026-10-09 对齐销售 saleDate；列表日期窗按此过滤） */
  returnDate: z.string(),
  /** 凭证打印状态（2026-10-09）：打印动作回写（开打印页按意图口径）；作废单不可标记；幂等 */
  printed: z.boolean(),
  remark: z.string().nullable(),
  operatorName: z.string(),
  createdAt: z.string(),
  /** 作废原因（cancelled 单且有值时展示，2026-10-10 理由恢复可选填） */
  cancelReason: z.string().nullable(),
  /** 编辑冲正重出的乐观锁版本（B3，对齐销售单） */
  updatedAt: z.string(),
  /** 并发令牌（2026-10-21，对齐销售单）：编辑时原样回传，服务端 CAS 比较 */
  version: z.number().int(),
  canCancel: z.boolean(),
  /** 未作废随时可编辑（铁律 10，2026-10-10 对齐销售单） */
  canEdit: z.boolean(),
  /** 结算方式（2026-10-13 资金往来回归）：赊账退货冲减客户往来余额 */
  settlement: settlementSchema(),
  items: z.array(SaleReturnItemDtoSchema),
});

export type SaleReturnDto = z.infer<typeof SaleReturnDtoSchema>;

export const SaleReturnListQuerySchema = refineDateWindow(
  PageQuerySchema.extend({
    /** 关键词（整单全文检索，2026-10-10 对齐销售列表：空格分词多词 AND，每词命中
     *  单头（退货单号/客户/原销售单号）或任意明细行（行级 searchText + 商品档案
     *  searchText 含拼音）——同单全词满足，跨词可跨行） */
    keyword: searchKeyword(),
    /** 按原销售单过滤（超退追溯/单据追溯）；缺省 = 全量列表 */
    salesOrderId: z.number().int().optional(),
    /** 隐藏已作废单据（未指定 status 时生效，默认视图态） */
    hideCancelled: z.boolean().optional(),
    /** 退货日期窗口（YYYY-MM-DD 闭区间；空 = 不限）——业务日期口径，与销售列表对账窗同款 */
    dateFrom: dateString.optional(),
    dateTo: dateString.optional(),
    /** 客户（精确；含停用存量往来） */
    customerId: z.number().int().optional(),
    /** 经办人（轻端点 /sale/return/operator-options 出选项） */
    operatorId: z.number().int().optional(),
    /** 按打印状态筛（退货凭证"未打印"清单） */
    printed: z.boolean().optional(),
  }),
  'dateFrom',
  'dateTo',
);
export type SaleReturnListQuery = z.infer<typeof SaleReturnListQuerySchema>;

export const SaleReturnItemInputSchema = z.object({
  /** null = 自定义行（非库存商品：只退钱不动库存，手打名称必填——服务端校验） */
  productId: z.number().int().nullable().default(null),
  /** 自定义行名称（productId 为空时必填，服务端校验；标准行忽略） */
  name: nullableTextField('名称', 100).default(null),
  qty: amount('数量必须是数字').refine((v) => Number(v) > 0, '数量须大于 0'),
  /** 折后退回单价（= 面价 × 折扣率 的计算结果，最终退回口径，可改；开单端计算器联动） */
  unitPrice: amount('单价必须是数字'),
  /** 折扣率存档（0.01–100，默认 100 = 无折扣；面价×折扣率=折后 的计算器结构对齐销售明细） */
  discountRate: discountRateSchema().default(100),
  /** 自定义行单位（可选；标准行忽略） */
  unit: nullableTextField('单位', 20).default(null),
  /** 自定义行规格型号（可选；标准行忽略） */
  spec: nullableTextField('规格', 50).default(null),
  /** 行级税率（自由输入 0–100 两位小数；原单带入的行继承原行；手选/自定义行默认 0 = 不加收） */
  taxRate: taxRateSchema().default(DEFAULT_TAX_RATE),
  /** 行备注（对齐销售明细行备注，可空） */
  remark: nullableTextField('备注', 200).default(null),
});
export type SaleReturnItemInput = z.infer<typeof SaleReturnItemInputSchema>;

export const SaleReturnCreateSchema = z.object({
  salesOrderId: z.number().int().nullable().default(null), // 可空 = 无关联退货（与关联退货同一形态，原单仅是带数快捷方式）
  customerId: z.number().int().nullable().default(null), // 散客退货可为空
  /** 退货日期（业务日期，可补录昨天退的单；开单页默认今天） */
  returnDate: dateString,
  remark: nullableTextField('备注', 500).default(null),
  items: z
    .array(SaleReturnItemInputSchema)
    .min(1, '至少一条退货明细')
    .max(ORDER_ITEMS_MAX, `一单最多 ${ORDER_ITEMS_MAX} 行明细，请拆分成多单`),
  /** 超退确认：关联原单且超出 可退余量 = 原售量 − 已退量 时，首提被 RETURN_QTY_EXCEEDED
   *  拒回，前端确认后置 true 重提放行（操作日志留痕"超额退货"） */
  confirmOverReturn: z.boolean().default(false),
  /** 结算方式（2026-10-13 资金往来回归）：关联原单时前端带出原单结算（服务端兜底继承），
   *  无关联默认现结；赊账退货冲减客户往来余额 */
  settlement: settlementSchema().default('cash'),
});
export type SaleReturnCreateDto = z.infer<typeof SaleReturnCreateSchema>;

// 作废（2026-10-09 对齐销售单作废定稿：警告确认即执行，原因录入退役——留痕走操作日志）
export const SaleReturnCancelSchema = z.object({
  id: z.number().int(),
  cancelReason: nullableTextField('作废原因', 200).default(null),
});
export type SaleReturnCancelDto = z.infer<typeof SaleReturnCancelSchema>;

// 编辑（2026-10-10 对齐销售单：未作废随时可改，保存 = 冲正重出——原标准行 reverse 扣回
// → 新明细 sale_return 回增 → 重算退款金额；printed 复位；乐观锁 = version CAS（B3）。
// 超退确认同 create（编辑的已退量剔除本单自身旧明细，避免"改自己"被旧数量误判超退）
export const SaleReturnUpdateSchema = z.object({
  id: z.number().int(),
  customerId: z.number().int().nullable().default(null),
  /** 退货日期（业务日期，可补录） */
  returnDate: dateString,
  remark: nullableTextField('备注', 500).optional(),
  items: z
    .array(SaleReturnItemInputSchema)
    .min(1, '至少一条退货明细')
    .max(ORDER_ITEMS_MAX, `一单最多 ${ORDER_ITEMS_MAX} 行明细，请拆分成多单`),
  confirmOverReturn: z.boolean().default(false),
  /** 结算方式（资金往来回归）：编辑可纠错，缺省保持现结（服务端保留已有值优先） */
  settlement: settlementSchema().default('cash'),
  /** 并发令牌（2026-10-21）：详情读到的 version 原样回传 */
  expectedVersion: z.number().int().min(0, '缺少版本信息'),
});
export type SaleReturnUpdateDto = z.infer<typeof SaleReturnUpdateSchema>;

/** 退货经办人选项（筛选用）：退货单经办人去重——数据来自单据本身，无需系统用户管理权限 */
export const SaleReturnOperatorDtoSchema = z.object({
  id: z.number(),
  name: z.string(),
});
export type SaleReturnOperatorDto = z.infer<typeof SaleReturnOperatorDtoSchema>;

export const saleReturnContracts = {
  saleReturnList: defineEndpoint('POST', '/sale/return/list', {
    body: SaleReturnListQuerySchema,
    response: PageResultSchema(SaleReturnDtoSchema).extend({
      /** 表尾合计（当前筛选全量，非当前页）：单数 / 退款金额 */
      totals: z.array(z.object({ label: z.string(), value: z.string() })).optional(),
    }),
  }),
  saleReturnDetail: defineEndpoint('POST', '/sale/return/detail', {
    body: SalesIdSchema,
    response: SaleReturnDtoSchema,
  }),
  saleReturnCreate: defineEndpoint('POST', '/sale/return/create', {
    body: SaleReturnCreateSchema,
    response: z.object({ returnNo: z.string(), id: z.number() }),
  }),
  /** 编辑（2026-10-10 对齐销售单）：冲正重出，返回编辑后详情 */
  saleReturnUpdate: defineEndpoint('POST', '/sale/return/update', {
    body: SaleReturnUpdateSchema,
    response: SaleReturnDtoSchema,
  }),
  /** 作废（管理员）：退回库存扣回（reverse 流水） */
  saleReturnCancel: defineEndpoint('POST', '/sale/return/cancel', {
    body: SaleReturnCancelSchema,
    response: z.object({ success: z.literal(true) }),
  }),
  /** 退货经办人选项（筛选用）：退货单经办人去重 */
  saleReturnOperatorOptions: defineEndpoint('POST', '/sale/return/operator-options', {
    response: z.object({ list: z.array(SaleReturnOperatorDtoSchema) }),
  }),
  /** 标记凭证已打印（2026-10-09）：打印动作回写；幂等（重复标记恒 true）；作废单不可标记 */
  saleReturnMarkPrinted: defineEndpoint('POST', '/sale/return/mark-printed', {
    body: SalesIdSchema,
    response: SaleReturnDtoSchema,
  }),
};
