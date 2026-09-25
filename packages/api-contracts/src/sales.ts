import { z } from 'zod';
import { dateString, defineEndpoint, PageQuerySchema, PageResultSchema } from './endpoint.js';
import { costDtoSchema, discountRateSchema, moneyDtoSchema, moneySchema, signedMoneyDtoSchema } from './money.js';

// ---------------------------------------------------------------------------
// 销售模块契约（REQUIREMENTS 3.3 / 5.2 / 规则 D 组）
// 两种开单（D1）：targetStatus=completed 即时出库扣库存；pending 存为待出库不记账。
// 赊账/部分收款必须先选客户（D3）。最低售价拦截（D4）已于 2026-09-12 随功能移除。
// unit_price = 折后成交单价；discount_rate 百分比存档（100 = 无折扣；>100 = 要票加点，
// 上限 200，2026-09-25 放开——面价商品 28/31 折与正常商品 100/110 同居单一乘法范式）。
// 整单优惠（2026-09-25）：discountAmount 让利额存档，totalAmount 为折后净额（应收口径），
// 折前合计 = totalAmount + discountAmount；服务端钳制 0 ≤ 优惠 ≤ 折前合计。
// 要票（D9，2026-09-25）：行级 invoiced 布尔（这行按含税价成交、参与开票）；开票参考
// invoiceSummary 为纯展示派生（money-core invoiceTaxSplit：含税额按法定税率价内拆分，
// 不落库不进应收）。
// ---------------------------------------------------------------------------

/** 法定拆税率（%）：开票参考把含税成交额价内拆为 不含税 + 税额 用，全局默认 */
export const INVOICE_TAX_RATE = 13;

/** 默认加点率（%）：开单页"加 N 个点"参考项的现算基准（正常商品要票加价的快捷参考） */
export const DEFAULT_SURCHARGE_RATE = 10;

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

export const PAYMENT_METHOD_NAMES: Record<PaymentMethod, string> = {
  cash: '现金',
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
  unitPrice: moneyDtoSchema(), // 折后成交价（要票行 = 含税价）
  discountRate: z.number(),
  /** 行级要票标记（D9）：这行按含税价成交、参与开票参考汇总 */
  invoiced: z.boolean(),
  costPrice: costDtoSchema().nullable(), // 仅出库后有快照；product.cost 权限过滤；自定义行恒 null
  amount: moneyDtoSchema(),
  remark: z.string().nullable(),
});

export type SalesOrderItemDto = z.infer<typeof SalesOrderItemDtoSchema>;

export const SalesOrderDtoSchema = z.object({
  id: z.number(),
  orderNo: z.string(),
  customerId: z.number().nullable(),
  customerName: z.string().nullable(), // null = 散客
  status: z.enum(['pending', 'completed', 'cancelled']),
  totalAmount: moneyDtoSchema(),
  /** 整单优惠存档（0 = 无）；折前合计 = totalAmount + discountAmount */
  discountAmount: moneyDtoSchema(),
  paidAmount: moneyDtoSchema(),
  paymentMethod: z.enum(['cash', 'wechat', 'alipay', 'bank', 'credit']),
  paymentStatus: z.enum(['unpaid', 'partial', 'paid']),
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
  /** 开票参考（D9，仅详情返回，存在要票行时）：含税基数按法定税率价内拆分，纯展示不落账 */
  invoiceSummary: z
    .object({
      base: moneyDtoSchema(),
      taxAmount: moneyDtoSchema(),
      amountExTax: moneyDtoSchema(),
    })
    .optional(),
  items: z.array(SalesOrderItemDtoSchema).optional(), // 仅详情返回（已知坑⑩）
});

export type SalesOrderDto = z.infer<typeof SalesOrderDtoSchema>;

// ---------------- 输入 ----------------

export const SalesListQuerySchema = PageQuerySchema.extend({
  status: z.enum(['pending', 'completed', 'cancelled']).optional(),
  keyword: z.string().optional(), // 单号 / 客户名
  /** 隐藏已作废单据（未指定 status 时生效） */
  hideCancelled: z.boolean().optional(),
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
  /** 折扣率存档（100 = 无折扣，>100 = 要票加点，0.01–200），0.01–200 */
  discountRate: discountRateSchema().default(100),
  /** 行级要票标记（D9）：这行按含税价成交、参与开票参考汇总；默认不要票 */
  invoiced: z.boolean().default(false),
  remark: z.string().max(200).nullable().default(null),
});
export type SalesItemInput = z.infer<typeof SalesItemInputSchema>;

export const SalesCreateSchema = z.object({
  customerId: z.number().int().nullable().default(null), // null = 散客
  saleDate: dateString,
  remark: z.string().max(500).nullable().default(null),
  items: z.array(SalesItemInputSchema).min(1, '至少一条销售明细'),
  /** 整单优惠（抹零/砍价让利，0 = 无）；服务端钳制 0 ≤ 优惠 ≤ 折前合计，应收 = 折前 − 优惠 */
  discountAmount: amount('整单优惠必须是数字').default('0'),
  /** cash/wechat/alipay/bank 收款方式；credit = 赊账（必须选客户，D3，服务端校验） */
  paymentMethod: z.enum(['cash', 'wechat', 'alipay', 'bank', 'credit']),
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
  /** 整单优惠（与 create 同口径：钳制 0 ≤ 优惠 ≤ 折前合计） */
  discountAmount: amount('整单优惠必须是数字').default('0'),
  paymentMethod: z.enum(['cash', 'wechat', 'alipay', 'bank', 'credit']),
  paidAmount: amount('实收金额必须是数字').default('0'),
  expectedUpdatedAt: z.string().min(1, '缺少版本信息'),
});
export type SalesUpdateDto = z.infer<typeof SalesUpdateSchema>;

export const SalesCancelSchema = z.object({
  id: z.number().int(),
  cancelReason: z.string().min(1, '请填写作废原因').max(200),
});
export type SalesCancelDto = z.infer<typeof SalesCancelSchema>;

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
  /** 该笔成交是否要票含税（D9）：参考面板标注"含票"，防 28/31 两轨混引 */
  invoiced: z.boolean(),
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
  /** 最近成交价参考：客户×商品集 → 每品最近一次成交（详见 SaleLastPriceQuerySchema 头注释） */
  saleLastPrice: defineEndpoint('POST', '/sale/last-price', {
    body: SaleLastPriceQuerySchema,
    response: z.object({ list: z.array(SaleLastPriceItemSchema) }),
  }),
};

// ---------------------------------------------------------------------------
// 销售退换货（3.3 / 5.2 / D6/D7）：一张单覆盖退货与换货（direction in/out）。
// 单事务：退回回库存 + 换出扣库存（不足拦截）+ 差价结算 + 应收冲减。原单不改状态。
// 差价 = 换出金额 - 退回金额：>0 客户补收 / <0 退现款 / =0 无；refund_method 一字两用
// （差价>0 = 补收方式；<0 = 退款方式；credit = 冲减应收不给现款）。
// ---------------------------------------------------------------------------

export const SaleReturnItemDtoSchema = z.object({
  id: z.number(),
  direction: z.enum(['in', 'out']),
  productId: z.number(),
  productName: z.string(),
  qty: moneyDtoSchema(),
  unitPrice: moneyDtoSchema(),
  costPrice: costDtoSchema().nullable(),
  amount: moneyDtoSchema(),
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
  returnAmount: moneyDtoSchema(),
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
});
export type SaleReturnItemInput = z.infer<typeof SaleReturnItemInputSchema>;

export const SaleReturnCreateSchema = z
  .object({
    salesOrderId: z.number().int().nullable().default(null), // 可空；无单退换货仅管理员（服务端校验）
    customerId: z.number().int().nullable().default(null), // 散客退货可为空
    refundMethod: z.enum(['cash', 'wechat', 'alipay', 'bank', 'credit']),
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
