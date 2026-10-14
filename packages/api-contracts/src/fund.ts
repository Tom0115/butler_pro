import { z } from 'zod';
import { dateString, defineEndpoint, PageQuerySchema, PageResultSchema } from './endpoint.js';
import { moneyDtoSchema, signedMoneyDtoSchema, signedMoneySchema } from './money.js';

// ---------------------------------------------------------------------------
// 资金往来域契约（REQUIREMENTS 3.x / 5.x；2026-10-13 最小回归——客户往来账）：
// 现实：钱由老板在系统外收，赊账客户按"给一部分"的方式还款，单据级核销不存在。
// 设计立场：收款与销售单解耦——收款单只记"某客户某日给了多少钱"，不做核销；
// 客户余额 = Σ(赊账销售应收) − Σ(赊账退货退款) − Σ(有效收款)，全流水推导零存储
// （与"库存 = Σ流水"同构，余额不同步的 bug 类被结构性消灭）。赊账单的"已结清/
// 部分收款"是按收款先后（FIFO）的展示推定，余额才是唯一权威数字。
// 恒现结升级为"现结/赊账"二分：开单时操作员标记结算方式（这是只有操作员知道的
 // 事实），现结不进余额（当场两清），赊账进余额等收款冲抵。
// ---------------------------------------------------------------------------

export const SETTLEMENT = {
  CASH: 'cash',
  CREDIT: 'credit',
} as const;

export type Settlement = z.infer<ReturnType<typeof settlementSchema>>;

/** 结算方式（销售/退货单上的成交方式标记；默认现结。标记是事实，可编辑纠错，
 *  但不随收款自动变化——收款在客户往来账冲抵，与单据解耦）。工厂函数风格
 *  对齐 moneySchema（调用处 settlementSchema()） */
export const settlementSchema = () => z.enum(['cash', 'credit']);

export const SETTLEMENT_NAMES: Record<Settlement, string> = {
  cash: '现结',
  credit: '赊账',
};

export const PAYMENT_STATUS = {
  COMPLETED: 'completed',
  CANCELLED: 'cancelled',
} as const;

export type PaymentStatus = (typeof PAYMENT_STATUS)[keyof typeof PAYMENT_STATUS];

export const PAYMENT_STATUS_NAMES: Record<PaymentStatus, string> = {
  completed: '有效',
  cancelled: '已作废',
};

// ---------------- 收款单 DTO / 输入 ----------------

export const PaymentDtoSchema = z.object({
  id: z.number(),
  paymentNo: z.string(),
  customerId: z.number(),
  customerName: z.string(),
  status: z.enum(['completed', 'cancelled']),
  /** 带符号金额：正 = 收客户款 / 负 = 退客户款（预收/多收调整） */
  amount: moneyDtoSchema(),
  paymentDate: z.string(),
  /** 收款方式文本快照（现金/微信/转账…，可空） */
  method: z.string().nullable(),
  cancelReason: z.string().nullable(),
  remark: z.string().nullable(),
  creatorName: z.string(),
  createdAt: z.string(),
});

export type PaymentDto = z.infer<typeof PaymentDtoSchema>;

export const PaymentCreateSchema = z.object({
  customerId: z.number().int(),
  /** 带符号金额（0 无意义拒绝；正收负退） */
  amount: signedMoneySchema('收款金额必须是数字').refine((v) => !/^-?0+(\.0+)?$/.test(v), '收款金额不能为 0'),
  paymentDate: dateString,
  method: z.string().max(50).nullable().default(null),
  remark: z.string().max(200).nullable().default(null),
});
export type PaymentCreateDto = z.infer<typeof PaymentCreateSchema>;

export const PaymentCancelSchema = z.object({
  id: z.number().int(),
  cancelReason: z.string().max(200).nullable().default(null),
});
export type PaymentCancelDto = z.infer<typeof PaymentCancelSchema>;

/** 按客户的收款记录分页（详情抽屉往来区） */
export const PaymentListQuerySchema = PageQuerySchema.extend({
  customerId: z.number().int(),
});
export type PaymentListQuery = z.infer<typeof PaymentListQuerySchema>;

// ---------------- 客户往来账（余额 + FIFO 推定 + 时序） ----------------

export const FundLedgerQuerySchema = z.object({
  customerId: z.number().int(),
});
export type FundLedgerQuery = z.infer<typeof FundLedgerQuerySchema>;

/** 赊账单的 FIFO 推定收款状态（纯展示推导零存储；余额才是权威数字） */
export const FundOrderStatusSchema = z.object({
  id: z.number(),
  orderNo: z.string(),
  saleDate: z.string(),
  /** 赊账应收（价税合计口径） */
  totalAmount: moneyDtoSchema(),
  /** 按 FIFO 已被后续退货/收款覆盖的金额（≤ totalAmount） */
  covered: moneyDtoSchema(),
  status: z.enum(['settled', 'partial', 'unpaid']),
});
export type FundOrderStatus = z.infer<typeof FundOrderStatusSchema>;

/** 往来时序事件（赊账销售 + / 赊账退货 − / 收款 −[负收款则 +]；金额/递推余额可负） */
export const FundLedgerEventSchema = z.object({
  date: z.string(),
  kind: z.enum(['sale', 'saleReturn', 'payment']),
  /** 单号/收款单号 */
  refNo: z.string(),
  /** 带符号发生额：赊账销售 + / 退货 − / 收款 −（负收款记 +） */
  amount: signedMoneyDtoSchema(),
  /** 事件后余额（时序递推） */
  runningBalance: signedMoneyDtoSchema(),
  /** 关联单据 id（sale/saleReturn 可点回单据；payment 为收款单 id） */
  refId: z.number(),
});
export type FundLedgerEvent = z.infer<typeof FundLedgerEventSchema>;

/** 客户往来账（余额 + FIFO 推定 + 时序）。余额/时序金额可负（预收/退款）→ 带符号 DTO */
export const FundLedgerDtoSchema = z.object({
  customerId: z.number(),
  customerName: z.string(),
  /** 余额 = 赊账应收 − 赊账退货退款 − 有效收款；正 = 客户欠 / 负 = 预收多收 / 0 = 两清 */
  balance: signedMoneyDtoSchema(),
  creditSales: moneyDtoSchema(),
  creditReturns: moneyDtoSchema(),
  /** 累计收款可负（负收款退款多于正收款时） */
  received: signedMoneyDtoSchema(),
  orders: z.array(FundOrderStatusSchema),
  events: z.array(FundLedgerEventSchema),
});

export type FundLedgerDto = z.infer<typeof FundLedgerDtoSchema>;

// ---------------- 端点 ----------------

export const fundContracts = {
  /** 收款单（客户级事实，不做单据核销） */
  paymentCreate: defineEndpoint('POST', '/fund/payment/create', {
    body: PaymentCreateSchema,
    response: PaymentDtoSchema,
  }),
  /** 作废收款（管理员）：留痕不删，余额随之回滚 */
  paymentCancel: defineEndpoint('POST', '/fund/payment/cancel', {
    body: PaymentCancelSchema,
    response: z.object({ success: z.literal(true) }),
  }),
  /** 按客户的收款记录（往来区时序/台账） */
  paymentList: defineEndpoint('POST', '/fund/payment/list', {
    body: PaymentListQuerySchema,
    response: PageResultSchema(PaymentDtoSchema),
  }),
  /** 客户往来账：余额 + 赊账单 FIFO 推定 + 时序（抽屉资金区一次拉齐） */
  customerLedger: defineEndpoint('POST', '/fund/customer-ledger', {
    body: FundLedgerQuerySchema,
    response: FundLedgerDtoSchema,
  }),
};
