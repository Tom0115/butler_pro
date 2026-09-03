import { z } from 'zod';
import { defineEndpoint, PageQuerySchema, PageResultSchema } from './endpoint.js';

// ---------------------------------------------------------------------------
// 销售模块契约（REQUIREMENTS 3.3 / 5.2 / 规则 D 组）
// 两种开单（D1）：targetStatus=completed 即时出库扣库存；pending 存为待出库不记账。
// 赊账/部分收款必须先选客户（D3）；成交价（折后）不得低于最低售价（D4）。
// unit_price = 折后成交单价；discount_rate 百分比存档（100 = 无折扣）。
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

const amount = (msg: string) => z.number({ message: msg }).min(0, '不能为负').multipleOf(0.01, '最多两位小数');
const dateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '日期格式须为 YYYY-MM-DD');

// ---------------- DTO ----------------

export const SalesOrderItemDtoSchema = z.object({
  id: z.number(),
  productId: z.number(),
  productName: z.string(),
  productCode: z.string(),
  spec: z.string().nullable(),
  unitName: z.string().nullable(),
  qty: z.number(),
  unitPrice: z.number(), // 折后成交价
  discountRate: z.number(),
  costPrice: z.number().nullable(), // 仅出库后有小数快照；product.cost 权限过滤
  amount: z.number(),
  remark: z.string().nullable(),
});

export type SalesOrderItemDto = z.infer<typeof SalesOrderItemDtoSchema>;

export const SalesOrderDtoSchema = z.object({
  id: z.number(),
  orderNo: z.string(),
  customerId: z.number().nullable(),
  customerName: z.string().nullable(), // null = 散客
  status: z.enum(['pending', 'completed', 'cancelled']),
  totalAmount: z.number(),
  paidAmount: z.number(),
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
  items: z.array(SalesOrderItemDtoSchema),
});

export type SalesOrderDto = z.infer<typeof SalesOrderDtoSchema>;

// ---------------- 输入 ----------------

export const SalesListQuerySchema = PageQuerySchema.extend({
  status: z.enum(['pending', 'completed', 'cancelled']).optional(),
  keyword: z.string().optional(), // 单号 / 客户名
});
export type SalesListQuery = z.infer<typeof SalesListQuerySchema>;

export const SalesItemInputSchema = z.object({
  productId: z.number().int({ message: '请选择商品' }),
  qty: amount('数量必须是数字').refine((v) => v > 0, '数量须大于 0'),
  /** 折后成交单价（服务端校验 ≥ 商品最低售价，D4） */
  unitPrice: amount('单价必须是数字'),
  /** 折扣率存档（100 = 无折扣），0.01–100 */
  discountRate: z
    .number()
    .min(0.01, '折扣率不合法')
    .max(100, '折扣率不合法')
    .multipleOf(0.01, '最多两位小数')
    .default(100),
  remark: z.string().max(200).nullable().default(null),
});
export type SalesItemInput = z.infer<typeof SalesItemInputSchema>;

export const SalesCreateSchema = z.object({
  customerId: z.number().int().nullable().default(null), // null = 散客
  saleDate: dateString,
  remark: z.string().max(500).nullable().default(null),
  items: z.array(SalesItemInputSchema).min(1, '至少一条销售明细'),
  /** cash/wechat/alipay/bank 收款方式；credit = 赊账（必须选客户，D3，服务端校验） */
  paymentMethod: z.enum(['cash', 'wechat', 'alipay', 'bank', 'credit']),
  /** 实收金额：省略 = 收清；部分收款填 0~total（差额挂应收，需选客户，服务端校验）；赊账 = 0 */
  paidAmount: amount('实收金额必须是数字').default(0),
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
  paymentMethod: z.enum(['cash', 'wechat', 'alipay', 'bank', 'credit']),
  paidAmount: amount('实收金额必须是数字').default(0),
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

export const salesContracts = {
  salesList: defineEndpoint('POST', '/sale/list', {
    body: SalesListQuerySchema,
    response: PageResultSchema(SalesOrderDtoSchema),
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
};
