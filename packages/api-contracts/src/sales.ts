import { z } from 'zod';
import { dateString, defineEndpoint, PageQuerySchema, PageResultSchema } from './endpoint.js';
import { ORDER_SETTLE_METHODS } from './constants.js';
import {
  costDtoSchema,
  discountRateSchema,
  moneyDtoSchema,
  moneySchema,
  signedMoneyDtoSchema,
  taxRateSchema,
  DEFAULT_TAX_RATE,
} from './money.js';

// ---------------------------------------------------------------------------
// 销售模块契约（REQUIREMENTS 3.3 / 5.2 / 规则 D 组）
// 两种开单（D1）：targetStatus=completed 即时出库扣库存；pending 存为待出库不记账。
// 赊账/部分收款必须先选客户（D3）。最低售价拦截（D4）已于 2026-09-12 随功能移除。
// unit_price = 折后成交单价（不含税口径）；discount_rate 百分比存档（100 = 无折扣）。
// 整单优惠（2026-09-25）：discountAmount 让利额存档，totalAmount 为折后净额（应收口径），
// 折前合计 = totalAmount + discountAmount；服务端钳制 0 ≤ 优惠 ≤ 折前价税合计。
// 价税口径（2026-09-26 价外税计入应收）：成交价为不含税单价，行级 taxRate 存档 +
// taxAmount = round2(amount × rate/100) 服务端算落库；应收 = totalAmount =
// Σ(金额 + 税额) − 优惠（收款/现结/FIFO/余额全下游含税）；税额合计 taxTotal 单头存档。
// 系统不判断税率合法性、不自动加价——税率填几客户就多付几。
// 开票记录（D11，2026-09-26）：单头 invoice_type/invoice_no/invoice_date 三字段，
// 状态推导不落库；与金额链解耦，补录零冲正；开票清单服务端组文本供复制发会计。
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

export const PAYMENT_METHODS = {
  CASH: 'cash',
  WECHAT: 'wechat',
  ALIPAY: 'alipay',
  BANK: 'bank',
  CREDIT: 'credit',
} as const;

export type PaymentMethod = (typeof PAYMENT_METHODS)[keyof typeof PAYMENT_METHODS];

// cash 显示名 2026-09-27 起为"现结"（结算方式二态化：收到钱不问渠道）；wechat/alipay/bank 仅历史存量展示
export const PAYMENT_METHOD_NAMES: Record<PaymentMethod, string> = {
  cash: '现结',
  wechat: '微信',
  alipay: '支付宝',
  bank: '银行转账',
  credit: '赊账',
};

export const SALES_PAYMENT_STATUS_NAMES: Record<string, string> = {
  unpaid: '未收款',
  partial: '部分收款',
  paid: '已收清',
};

// 开票记录（D11，2026-09-26）：发票类型 + 发票号/日期，开票状态推导不落库——
// 未开票（type=none）/ 待开票（已选类型未出票）/ 已开票（发票号已回填）。
// 与金额链完全解耦（不进应收/库存/FIFO），事后补录零冲正；电子/纸质不区分（全电时代
// 介质差异非业务差异），发票代码无字段（全电只有 20 位号码）
export const SALES_INVOICE_TYPES = {
  NONE: 'none',
  GENERAL: 'general',
  SPECIAL: 'special',
} as const;

export type SalesInvoiceType = (typeof SALES_INVOICE_TYPES)[keyof typeof SALES_INVOICE_TYPES];

export const SALES_INVOICE_TYPE_NAMES: Record<SalesInvoiceType, string> = {
  none: '不开票',
  general: '普票',
  special: '专票',
};

export const SALES_INVOICE_STATUSES = {
  NONE: 'none',
  PENDING: 'pending',
  INVOICED: 'invoiced',
} as const;

export type SalesInvoiceStatus = (typeof SALES_INVOICE_STATUSES)[keyof typeof SALES_INVOICE_STATUSES];

export const SALES_INVOICE_STATUS_NAMES: Record<SalesInvoiceStatus, string> = {
  none: '未开票',
  pending: '待开票',
  invoiced: '已开票',
};

// 发票号码：全电 20 位 / 旧纸质 8 位，纯数字
const INVOICE_NO_PATTERN = /^\d{8,20}$/;

const amount = moneySchema;

// ---------------- DTO ----------------

export const SalesOrderItemDtoSchema = z.object({
  id: z.number(),
  /** null = 自定义行（非库存商品，手打名称，不出库不扣库存不记成本） */
  productId: z.number().nullable(),
  productName: z.string(),
  productCode: z.string().nullable(), // 自定义行为 null
  spec: z.string().nullable(),
  unitName: z.string().nullable(),
  qty: moneyDtoSchema(),
  /** 档案售价快照（行创建时点商品 sale_price，服务端写入；null = 自定义行/存量历史行） */
  listPrice: moneyDtoSchema().nullable(),
  unitPrice: moneyDtoSchema(), // 折后成交价（不含税口径）
  discountRate: z.number(),
  costPrice: costDtoSchema().nullable(), // 仅出库后有快照；product.cost 权限过滤；自定义行恒 null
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
  status: z.enum(['pending', 'completed', 'cancelled']),
  /** 应收 = Σ(金额 + 税额) − 优惠（价税合计口径，2026-09-26 含税） */
  totalAmount: moneyDtoSchema(),
  /** 税额合计快照 = Σ行税额（折前）；折前价税合计 = totalAmount + discountAmount */
  taxTotal: moneyDtoSchema(),
  /** 整单优惠存档（0 = 无）；折前价税合计 = totalAmount + discountAmount */
  discountAmount: moneyDtoSchema(),
  paidAmount: moneyDtoSchema(),
  paymentMethod: z.enum(['cash', 'wechat', 'alipay', 'bank', 'credit']),
  paymentStatus: z.enum(['unpaid', 'partial', 'paid']),
  /** 开票记录（D11）：发票类型 none=不开票（默认）/general 普票/special 专票 */
  invoiceType: z.enum(['none', 'general', 'special']),
  /** 发票号码（8–20 位数字；null = 未开出），与 invoiceDate 同填同空 */
  invoiceNo: z.string().nullable(),
  /** 开票日期 YYYY-MM-DD；与 invoiceNo 同填同空 */
  invoiceDate: z.string().nullable(),
  /** 开票状态（推导不落库）：none 未开票 / pending 待开票（已选类型未出票）/ invoiced 已开票 */
  invoiceStatus: z.enum(['none', 'pending', 'invoiced']),
  saleDate: z.string(),
  completedAt: z.string().nullable(),
  cancelReason: z.string().nullable(),
  remark: z.string().nullable(),
  creatorName: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  canEdit: z.boolean(),
  canExecute: z.boolean(),
  canCancel: z.boolean(),
  /** 已退数量（退换货单聚合，direction=in，D7："已退 X 件"；仅详情返回） */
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

export const SalesListQuerySchema = PageQuerySchema.extend({
  status: z.enum(['pending', 'completed', 'cancelled']).optional(),
  keyword: z.string().optional(), // 单号 / 客户名 / 发票号（服务端 OR 匹配）
  /** 隐藏已作废单据（未指定 status 时生效） */
  hideCancelled: z.boolean().optional(),
  /** 按发票类型筛（专票台账 = special） */
  invoiceType: z.enum(['none', 'general', 'special']).optional(),
  /** 按开票状态筛（推导口径：待开票 = 已选类型未出票，跟进"发会计未回"清单） */
  invoiceStatus: z.enum(['none', 'pending', 'invoiced']).optional(),
});
export type SalesListQuery = z.infer<typeof SalesListQuerySchema>;

/** 商品明细视图：当前筛选下按商品汇总（对标智慧记"商品明细"切换视图） */
export const SalesItemSummaryQuerySchema = SalesListQuerySchema.omit({ page: true, pageSize: true });
export type SalesItemSummaryQuery = z.infer<typeof SalesItemSummaryQuerySchema>;

export const SalesItemSummaryDtoSchema = z.object({
  productId: z.number(),
  code: z.string(),
  name: z.string(),
  spec: z.string().nullable(),
  unitName: z.string(),
  qty: moneyDtoSchema(),
  amount: moneyDtoSchema(),
});
export type SalesItemSummaryDto = z.infer<typeof SalesItemSummaryDtoSchema>;

export const SalesItemInputSchema = z.object({
  /** null = 自定义行（非库存商品，如从同行拿货代卖：手打名称、不出库不扣库存不记成本） */
  productId: z.number().int().nullable().default(null),
  /** 自定义行名称（productId 为空时必填，服务端校验） */
  name: z.string().max(100).nullable().default(null),
  qty: amount('数量必须是数字').refine((v) => Number(v) > 0, '数量须大于 0'),
  /** 折后成交单价 */
  unitPrice: amount('单价必须是数字'),
  /** 自定义行单位（可选，如 个/台/米；标准行由商品档案带出，此字段忽略） */
  unit: z.string().max(20).nullable().default(null),
  /** 折扣率存档（100 = 无折扣），0.01–100 */
  discountRate: discountRateSchema().default(100),
  /** 行级税率（自由输入 0–100 两位小数，默认 0 = 不加收；常用候选见 TAX_RATE_OPTIONS）；价外税计入应收——填几客户多付几；退回行由原单行继承 */
  taxRate: taxRateSchema().default(DEFAULT_TAX_RATE),
  remark: z.string().max(200).nullable().default(null),
});
export type SalesItemInput = z.infer<typeof SalesItemInputSchema>;

export const SalesCreateSchema = z.object({
  customerId: z.number().int().nullable().default(null), // null = 散客
  saleDate: dateString,
  remark: z.string().max(500).nullable().default(null),
  items: z.array(SalesItemInputSchema).min(1, '至少一条销售明细'),
  /** 整单优惠（抹零/砍价让利，0 = 无）；服务端钳制 0 ≤ 优惠 ≤ 折前价税合计，应收 = 折前价税合计 − 优惠 */
  discountAmount: amount('整单优惠必须是数字').default('0'),
  /** cash=现结（不问渠道）/ credit=赊账（必须选客户，D3，服务端校验）；渠道四值为历史存量，输入不接受 */
  paymentMethod: z.enum(ORDER_SETTLE_METHODS),
  /** 实收金额：省略 = 收清；部分收款填 0~total（差额挂应收，需选客户，服务端校验）；赊账 = 0 */
  paidAmount: amount('实收金额必须是数字').default('0'),
  /** pending = 存为待出库（不扣库存不记账）；completed = 立即出库（D1） */
  targetStatus: z.enum(['pending', 'completed']),
});

export type SalesCreateDto = z.infer<typeof SalesCreateSchema>;

export const SalesExecuteSchema = z.object({ id: z.number().int() });
export type SalesExecuteDto = z.infer<typeof SalesExecuteSchema>;

/** 编辑：pending 自由改；completed 自动冲正重出。乐观锁 expectedUpdatedAt（B3） */
export const SalesUpdateSchema = z.object({
  id: z.number().int(),
  customerId: z.number().int().nullable().default(null),
  saleDate: dateString,
  remark: z.string().max(500).nullable().default(null),
  items: z.array(SalesItemInputSchema).min(1, '至少一条销售明细'),
  /** 整单优惠（与 create 同口径：钳制 0 ≤ 优惠 ≤ 折前价税合计） */
  discountAmount: amount('整单优惠必须是数字').default('0'),
  paymentMethod: z.enum(ORDER_SETTLE_METHODS),
  paidAmount: amount('实收金额必须是数字').default('0'),
  expectedUpdatedAt: z.string().min(1, '缺少版本信息'),
});
export type SalesUpdateDto = z.infer<typeof SalesUpdateSchema>;

export const SalesCancelSchema = z.object({
  id: z.number().int(),
  cancelReason: z.string().min(1, '请填写作废原因').max(200),
});
export type SalesCancelDto = z.infer<typeof SalesCancelSchema>;

// 开票补录（D11）：轻量专径，不动单据其余字段（与金额链解耦，改单不冲正不重出）。
// 联动规则：none → 号码/日期必须空；普票/专票 → 号码与日期同填（已开票）或同空（待开票）
export const SalesInvoiceUpdateSchema = z
  .object({
    id: z.number().int(),
    invoiceType: z.enum(['none', 'general', 'special']),
    invoiceNo: z.string().regex(INVOICE_NO_PATTERN, '发票号码须为 8–20 位数字').nullable().default(null),
    invoiceDate: dateString.nullable().default(null),
    expectedUpdatedAt: z.string().min(1, '缺少版本信息'),
  })
  .refine((v) => {
    if (v.invoiceType === 'none') return v.invoiceNo == null && v.invoiceDate == null;
    return (v.invoiceNo == null) === (v.invoiceDate == null);
  }, {
    message: '选"不开票"时发票号/日期须为空；选普票/专票时发票号与日期要么全空（待开票）要么齐全',
    path: ['invoiceNo'],
  });
export type SalesInvoiceUpdateDto = z.infer<typeof SalesInvoiceUpdateSchema>;

export const SalesIdSchema = z.object({ id: z.number().int() });
export type SalesIdDto = z.infer<typeof SalesIdSchema>;

// ---------------- 最近成交价参考（开单单价格下拉，3.3，2026-09-24） ----------------

// 口径：仅 completed 单（pending 未出库可改价、cancelled 交易未发生，均不参与）；取"该客户×该商品"
// 最近一行明细（明细行倒序，同单多行取最后一行）；unit_price 为折后成交价（实付口径）。
// 散客（customerId 空）前端不查；批量 ≤ 50 品一次拉齐开单页全部行
export const SaleLastPriceQuerySchema = z.object({
  customerId: z.number().int(),
  productIds: z.array(z.number().int()).min(1).max(50),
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
  /** 商品明细视图：按商品汇总当前筛选的全部明细 */
  salesItemSummary: defineEndpoint('POST', '/sale/item-summary', {
    body: SalesItemSummaryQuerySchema,
    response: z.object({ list: z.array(SalesItemSummaryDtoSchema) }),
  }),
  salesDetail: defineEndpoint('POST', '/sale/detail', {
    body: SalesIdSchema,
    response: SalesOrderDtoSchema,
  }),
  salesCreate: defineEndpoint('POST', '/sale/create', {
    body: SalesCreateSchema,
    response: SalesOrderDtoSchema,
  }),
  /** 待出库单执行出库：校验库存 → 扣减 → 成本快照 → 转 completed（D1） */
  salesExecute: defineEndpoint('POST', '/sale/execute', {
    body: SalesExecuteSchema,
    response: SalesOrderDtoSchema,
  }),
  salesUpdate: defineEndpoint('POST', '/sale/update', {
    body: SalesUpdateSchema,
    response: SalesOrderDtoSchema,
  }),
  /** 作废（管理员）：completed 整单回滚库存与账款（reverse 流水），pending 直接取消 */
  salesCancel: defineEndpoint('POST', '/sale/cancel', {
    body: SalesCancelSchema,
    response: z.object({ success: z.literal(true) }),
  }),
  /** 开票补录（D11）：只改发票三字段，乐观锁防并发；作废单不可补录 */
  salesInvoiceUpdate: defineEndpoint('POST', '/sale/invoice-update', {
    body: SalesInvoiceUpdateSchema,
    response: SalesOrderDtoSchema,
  }),
  /** 开票清单（D11）：服务端组好的交接文本（明细行净额折算 + 抬头四要素 + 合计核对），前端复制发会计 */
  salesInvoiceSheet: defineEndpoint('POST', '/sale/invoice-sheet', {
    body: SalesIdSchema,
    response: z.object({ text: z.string() }),
  }),
  /** 最近成交价参考：客户×商品集 → 每品最近一次成交（详见 SaleLastPriceQuerySchema 头注释） */
  saleLastPrice: defineEndpoint('POST', '/sale/last-price', {
    body: SaleLastPriceQuerySchema,
    response: z.object({ list: z.array(SaleLastPriceItemSchema) }),
  }),
};

// ---------------------------------------------------------------------------
// 销售退换货（3.3 / 5.2 / D6/D7）：一张单覆盖退货与换货（direction in/out）。
// 单事务：退回回库存 + 换出扣库存（不足拦截）+ 差价结算 + 应收冲减。原单不改状态。
// 金额口径（2026-09-26 含税）：退回/换出/差价均为价税合计口径 = Σ行(金额 + 税额)，
// 与应收同口径（客户付过税退回时一并退）。
// 差价 = 换出价税合计 - 退回价税合计：>0 客户补收 / <0 退现款 / =0 无；
// refund_method 一字两用（差价>0 = 补收方式；<0 = 退款方式；credit = 冲减应收不给现款）。
// ---------------------------------------------------------------------------

export const SaleReturnItemDtoSchema = z.object({
  id: z.number(),
  direction: z.enum(['in', 'out']),
  productId: z.number(),
  productName: z.string(),
  qty: moneyDtoSchema(),
  unitPrice: moneyDtoSchema(),
  costPrice: costDtoSchema().nullable(),
  /** 行不含税金额 = round2(qty × unitPrice) */
  amount: moneyDtoSchema(),
  /** 行级税率（从原销售行继承；换出行按默认）；0 = 不加收 */
  taxRate: z.number(),
  /** 行税额快照 = round2(amount × taxRate/100)，服务端算落库 */
  taxAmount: moneyDtoSchema(),
});

export type SaleReturnItemDto = z.infer<typeof SaleReturnItemDtoSchema>;

export const SaleReturnDtoSchema = z.object({
  id: z.number(),
  returnNo: z.string(),
  type: z.enum(['return', 'exchange']),
  salesOrderId: z.number().nullable(),
  salesOrderNo: z.string().nullable(),
  customerId: z.number().nullable(),
  customerName: z.string().nullable(),
  status: z.enum(['completed', 'cancelled']),
  /** 退回金额合计 = Σ退回行(金额 + 税额)，价税合计口径 */
  returnAmount: moneyDtoSchema(),
  /** 换出金额合计 = Σ换出行(金额 + 税额)，价税合计口径 */
  exchangeAmount: moneyDtoSchema(),
  diffAmount: signedMoneyDtoSchema(), // 负 = 应退客户现款
  refundMethod: z.enum(['cash', 'wechat', 'alipay', 'bank', 'credit']),
  remark: z.string().nullable(),
  operatorName: z.string(),
  createdAt: z.string(),
  canCancel: z.boolean(),
  items: z.array(SaleReturnItemDtoSchema),
});

export type SaleReturnDto = z.infer<typeof SaleReturnDtoSchema>;

export const SaleReturnListQuerySchema = PageQuerySchema.extend({
  keyword: z.string().optional(), // 退货单号 / 客户名
});
export type SaleReturnListQuery = z.infer<typeof SaleReturnListQuerySchema>;

export const SaleReturnItemInputSchema = z.object({
  direction: z.enum(['in', 'out']),
  productId: z.number().int({ message: '请选择商品' }),
  qty: amount('数量必须是数字').refine((v) => Number(v) > 0, '数量须大于 0'),
  /** 退回 = 原售价默认可改；换出 = 现售价 */
  unitPrice: amount('单价必须是数字'),
  /** 行级税率（自由输入 0–100 两位小数；原单带入的退回行继承原行；换出/手选行默认 0 = 不加收） */
  taxRate: taxRateSchema().default(DEFAULT_TAX_RATE),
});
export type SaleReturnItemInput = z.infer<typeof SaleReturnItemInputSchema>;

export const SaleReturnCreateSchema = z
  .object({
    salesOrderId: z.number().int().nullable().default(null), // 可空；无单退换货仅管理员（服务端校验）
    customerId: z.number().int().nullable().default(null), // 散客退货可为空
    refundMethod: z.enum(ORDER_SETTLE_METHODS),
    remark: z.string().max(500).nullable().default(null),
    items: z.array(SaleReturnItemInputSchema).min(1, '至少一条退换明细'),
  })
  .refine((v) => v.items.some((i) => i.direction === 'in'), {
    message: '至少一条退回明细',
    path: ['items'],
  });
export type SaleReturnCreateDto = z.infer<typeof SaleReturnCreateSchema>;

export const SaleReturnCancelSchema = z.object({
  id: z.number().int(),
  cancelReason: z.string().min(1, '请填写作废原因').max(200),
});
export type SaleReturnCancelDto = z.infer<typeof SaleReturnCancelSchema>;

export const saleReturnContracts = {
  saleReturnList: defineEndpoint('POST', '/sale/return/list', {
    body: SaleReturnListQuerySchema,
    response: PageResultSchema(SaleReturnDtoSchema),
  }),
  saleReturnDetail: defineEndpoint('POST', '/sale/return/detail', {
    body: SalesIdSchema,
    response: SaleReturnDtoSchema,
  }),
  saleReturnCreate: defineEndpoint('POST', '/sale/return/create', {
    body: SaleReturnCreateSchema,
    response: z.object({ returnNo: z.string() }),
  }),
  /** 作废（管理员）：退回行扣回、换出行回加（reverse 流水） */
  saleReturnCancel: defineEndpoint('POST', '/sale/return/cancel', {
    body: SaleReturnCancelSchema,
    response: z.object({ success: z.literal(true) }),
  }),
};
