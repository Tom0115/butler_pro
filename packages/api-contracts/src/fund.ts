import { z } from 'zod';
import { dateString, defineEndpoint, PageQuerySchema, PageResultSchema, refineDateWindow } from './core/endpoint.js';
import {
  moneyDtoSchema,
  moneySchema,
  signedMoneyDtoSchema,
  signedMoneySchema,
} from './core/money.js';
import { nullableTextField, searchKeyword } from './core/text-field.js';

// ---------------------------------------------------------------------------
// 资金往来域契约（REQUIREMENTS 3.5 / 5.8）：
// 现实：钱由老板在系统外收，赊账客户按"给一部分"的方式还款，单据级核销不存在。
// 设计立场：收款与销售单解耦——收款单只记"某客户某日给了多少钱"，不做核销；
// 客户余额 = Σ(赊账销售应收) − Σ(赊账退货退款) − Σ(收款 + 收款优惠) + Σ(期初欠款)，
// 全流水推导零存储（与"库存 = Σ流水"同构，余额不同步的 bug 类被结构性消灭）。
// 赊账单的"已结清/部分收款"是按收款先后（FIFO）的展示推定，余额才是唯一权威数字。
// 结算二分（settlement）：开单时操作员标记现结/赊账事实——现结不进余额（当场两清），
// 赊账进余额等收款冲抵。
// 收款单是一等页面（列表 + 开单页）；编辑按铁律 10 放开——未作废收款单随时可改
// （余额全流水推导自动纠偏，无衍生数据需要冲正），作废留痕（cancelled 行永不修改删除）。
// 单据级字段：writeOffAmount 优惠/减免（抹零与让利清账——金额在单上，不另立单据）；
// opening_debts 期初欠款（QC 单号，存量老账建账，仅管理员 fund.opening）；
// 列表 totals 含优惠合计与按方式日结段。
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

// 状态 wire 枚举只此一份（裸字面量归位域常量；零外部消费故不导出）：收款单/期初欠款 DTO 引用同一实例
const paymentStatusSchema = z.enum([PAYMENT_STATUS.COMPLETED, PAYMENT_STATUS.CANCELLED]);

// ---------------- 收款单 DTO / 输入 ----------------

export const PaymentDtoSchema = z.object({
  id: z.number(),
  paymentNo: z.string(),
  customerId: z.number(),
  customerName: z.string(),
  status: paymentStatusSchema,
  /** 带符号金额：正 = 收客户款 / 负 = 退客户款（预收/多收调整；纯减免单为 0.00） */
  amount: signedMoneyDtoSchema(),
  /** 优惠/减免（非负 canonical）：抹零、整单让利；恒等式独立冲减项 */
  writeOffAmount: moneyDtoSchema(),
  paymentDate: z.string(),
  /** 收款方式文本快照（现金/微信/转账…，可空） */
  method: z.string().nullable(),
  cancelReason: z.string().nullable(),
  remark: z.string().nullable(),
  creatorName: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  /** 并发令牌（2026-10-21）：编辑时原样回传，服务端 CAS 比较 */
  version: z.number().int(),
  canEdit: z.boolean(),
  canCancel: z.boolean(),
});

export type PaymentDto = z.infer<typeof PaymentDtoSchema>;

/** 收款/优惠组合校验（create/update 共用语义）：
 *  - 退款单（amount < 0）不可带优惠；
 *  - 收款与优惠至少一项非零（纯减免清账单 amount = 0 + 优惠 > 0 合法） */
export const paymentAmountComboRefine = <T extends { amount: string; writeOffAmount: string | null }>(
  v: T,
): boolean => {
  const a = Number(v.amount);
  const w = Number(v.writeOffAmount ?? 0);
  if (a < 0 && w > 0) return false;
  return a !== 0 || w > 0;
};

export const PaymentCreateSchema = z
  .object({
    customerId: z.number().int(),
    /** 带符号金额（正收负退；纯减免单可为 0） */
    amount: signedMoneySchema('收款金额必须是数字'),
    /** 优惠/减免（非负；抹零、整单让利清账） */
    writeOffAmount: moneySchema('优惠金额必须是数字').nullable().default(null),
    paymentDate: dateString,
    method: nullableTextField('收款方式', 50).default(null),
    remark: nullableTextField('备注', 200).default(null),
  })
  .refine(paymentAmountComboRefine, '收款金额与优惠不能同时为 0；退款单不可带优惠');
export type PaymentCreateDto = z.infer<typeof PaymentCreateSchema>;

/** 编辑（铁律 10）：未作废随时可改，含改挂客户（记错客户的纠错）；
 *  乐观锁 = version CAS（B3，与进货/销售编辑同口径）。
 *  文本字段用 .optional() 而非 .default(null)：差量语义（坑 109）——undefined = 不改动、
 *  显式 null = 清空。此前 .default(null) 会让"漏传 remark"变成"把备注清空"且无提示。 */
export const PaymentUpdateSchema = z
  .object({
    id: z.number().int(),
    customerId: z.number().int(),
    amount: signedMoneySchema('收款金额必须是数字'),
    // 优惠参与金额恒等式：服务层是 moneyText(dto.writeOffAmount ?? '0')，漏传即按 0 入账。
    // 这里保持 .default(null)（不收 optional）——真漏传时宁可显式记为 0，也不让 undefined
    // 带着"可能是没改"的歧义流进金额计算
    writeOffAmount: moneySchema('优惠金额必须是数字').nullable().default(null),
    paymentDate: dateString,
    method: nullableTextField('收款方式', 50).optional(),
    remark: nullableTextField('备注', 200).optional(),
    /** 并发令牌（2026-10-21）：详情读到的 version 原样回传 */
    expectedVersion: z.number().int().min(0, '缺少版本信息'),
  })
  .refine(paymentAmountComboRefine, '收款金额与优惠不能同时为 0；退款单不可带优惠');
export type PaymentUpdateDto = z.infer<typeof PaymentUpdateSchema>;

export const PaymentCancelSchema = z.object({
  id: z.number().int(),
  cancelReason: nullableTextField('作废原因', 200).default(null),
});
export type PaymentCancelDto = z.infer<typeof PaymentCancelSchema>;

export const PaymentIdSchema = z.object({ id: z.number().int() });
export type PaymentIdDto = z.infer<typeof PaymentIdSchema>;

/** 收款单流水分页（2026-10-15 页面化：全店流水；customerId 可选按客户过滤） */
export const PaymentListQuerySchema = refineDateWindow(
  PageQuerySchema.extend({
    customerId: z.number().int().optional(),
    /** 关键词：单号/客户名称/备注/方式 contains */
    keyword: searchKeyword(),
    /** 收款日期窗口（YYYY-MM-DD 闭区间；空 = 不限） */
    dateFrom: dateString.optional(),
    dateTo: dateString.optional(),
    /** 隐藏已作废单据（默认视图态，不计入筛选徽标） */
    hideCancelled: z.boolean().optional(),
  }),
  'dateFrom',
  'dateTo',
);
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

/** 往来时序事件（赊账销售 + / 赊账退货 − / 收款 −[含单上优惠合并计，负收款则 +] /
 *  期初欠款 +；金额/递推余额可负） */
export const FundLedgerEventSchema = z.object({
  date: z.string(),
  kind: z.enum(['sale', 'saleReturn', 'payment', 'opening']),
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
  /** 余额 = 赊账应收 − 赊账退货退款 − 有效收款 − 收款优惠 + 期初欠款；正 = 客户欠 / 负 = 预收多收 / 0 = 两清 */
  balance: signedMoneyDtoSchema(),
  creditSales: moneyDtoSchema(),
  creditReturns: moneyDtoSchema(),
  /** 累计收款可负（负收款退款多于正收款时；不含单上优惠） */
  received: signedMoneyDtoSchema(),
  /** 累计优惠/减免（收款单 writeOffAmount 合计） */
  totalWriteOff: moneyDtoSchema(),
  /** 累计期初欠款（建账存量） */
  totalOpening: moneyDtoSchema(),
  orders: z.array(FundOrderStatusSchema),
  events: z.array(FundLedgerEventSchema),
});

// ---------------- 期初欠款（QC 单号；上生产存量老账建账，仅管理员） ----------------

export const OPENING_DEBT_STATUS = {
  COMPLETED: 'completed',
  CANCELLED: 'cancelled',
} as const;

export type OpeningDebtStatus = (typeof OPENING_DEBT_STATUS)[keyof typeof OPENING_DEBT_STATUS];

export const OpeningDebtDtoSchema = z.object({
  id: z.number(),
  debtNo: z.string(),
  customerId: z.number(),
  customerName: z.string(),
  status: paymentStatusSchema,
  /** 期初欠款（非负，> 0：老账应收起点；客户预付老账走负收款单不在此） */
  amount: moneyDtoSchema(),
  debtDate: z.string(),
  remark: z.string().nullable(),
  cancelReason: z.string().nullable(),
  creatorName: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  canCancel: z.boolean(),
});
export type OpeningDebtDto = z.infer<typeof OpeningDebtDtoSchema>;

export const OpeningDebtCreateSchema = z.object({
  customerId: z.number().int(),
  amount: moneySchema('期初欠款必须是数字').refine((v) => Number(v) > 0, '期初欠款须大于 0'),
  debtDate: dateString,
  remark: nullableTextField('备注', 200).default(null),
});
export type OpeningDebtCreateDto = z.infer<typeof OpeningDebtCreateSchema>;

export const OpeningDebtCancelSchema = z.object({
  id: z.number().int(),
  cancelReason: nullableTextField('作废原因', 200).default(null),
});
export type OpeningDebtCancelDto = z.infer<typeof OpeningDebtCancelSchema>;

export const OpeningDebtListQuerySchema = z.object({
  customerId: z.number().int(),
});
export type OpeningDebtListQuery = z.infer<typeof OpeningDebtListQuerySchema>;

export type FundLedgerDto = z.infer<typeof FundLedgerDtoSchema>;

// ---------------- 客户对账单（期间对账工作台 + 打印票样） ----------------

export const FundStatementQuerySchema = refineDateWindow(
  PageQuerySchema.extend({
    customerId: z.number().int(),
    dateFrom: dateString,
    dateTo: dateString,
    /** 显示明细：单据行返回商品明细行（管家婆式"显示明细"勾选） */
    includeItems: z.boolean().default(false),
  }),
  'dateFrom',
  'dateTo',
);
export type FundStatementQuery = z.infer<typeof FundStatementQuerySchema>;

/** 商品明细行（显示明细勾选时随单据行返回；退货行数量/金额为负）
 *  坑 64（可负字段误配非负 canonical 校验）：qty 与 amount 都必须带符号——
 *  退货行由服务端 `neg(...)` 输出负值，非负 DTO 会让整张对账单在前端 parse 失败。 */
export const FundStatementItemSchema = z.object({
  productName: z.string(),
  spec: z.string().nullable(),
  unitName: z.string().nullable(),
  qty: signedMoneyDtoSchema(),
  price: moneyDtoSchema(),
  /** 行价税合计（与应收/退款同口径；退货行负） */
  amount: signedMoneyDtoSchema(),
});
export type FundStatementItem = z.infer<typeof FundStatementItemSchema>;

/** 对账单单据级行（期初欠款不单列——并入期初余额，由前端固定首行渲染） */
export const FundStatementRowSchema = z.object({
  date: z.string(),
  kind: z.enum(['sale', 'saleReturn', 'payment']),
  refNo: z.string(),
  /** 摘要（收款式："现金收款（含优惠 17.60）"；打印票样用） */
  abstract: z.string(),
  /** 应收金额：销售 = 价税合计应收 / 退货 = 退款金额 / 收款 = 0 */
  receivable: moneyDtoSchema(),
  /** 实收金额：收款单实收（不含优惠）/ 其他 = 0；**负收款（退款）时为负** */
  received: signedMoneyDtoSchema(),
  /** 优惠金额：收款单减免 / 其他 = 0 */
  writeOff: moneyDtoSchema(),
  /** 欠款增量：销售 + / 退货 − / 收款(含优惠) − */
  amount: signedMoneyDtoSchema(),
  /** 逐笔递推余额 */
  balance: signedMoneyDtoSchema(),
  refId: z.number(),
  /** 商品明细行（includeItems 且单据行返回；期初/收款行无） */
  items: z.array(FundStatementItemSchema).optional(),
});
export type FundStatementRow = z.infer<typeof FundStatementRowSchema>;

/** 客户对账单（2026-10-15）：期初 = 窗前全部流水 + 窗内期初欠款并入；
 *  期末 = 期初 + 赊账 − 退货 − 收款 − 优惠；分项小计非负（全窗口径，非当前页）；
 *  rows 为当前页单据行（分页切片），total = 单据行总数 */
export const FundStatementDtoSchema = z.object({
  customerId: z.number(),
  customerName: z.string(),
  dateFrom: z.string(),
  dateTo: z.string(),
  openingBalance: signedMoneyDtoSchema(),
  totalSale: moneyDtoSchema(),
  totalReturn: moneyDtoSchema(),
  /** 实收合计：含负收款（退款）可能为负 */
  totalPay: signedMoneyDtoSchema(),
  totalWriteOff: moneyDtoSchema(),
  closingBalance: signedMoneyDtoSchema(),
  total: z.number(),
  rows: z.array(FundStatementRowSchema),
});

export type FundStatementDto = z.infer<typeof FundStatementDtoSchema>;

// ---------------- 端点 ----------------

export const fundContracts = {
  /** 收款单（客户级事实，不做单据核销） */
  paymentCreate: defineEndpoint('POST', '/fund/payment/create', {
    body: PaymentCreateSchema,
    response: PaymentDtoSchema,
  }),
  /** 编辑收款（铁律 10：未作废随时可改；乐观锁 B3） */
  paymentUpdate: defineEndpoint('POST', '/fund/payment/update', {
    body: PaymentUpdateSchema,
    response: PaymentDtoSchema,
  }),
  /** 作废收款（管理员）：留痕不删，余额随之回滚 */
  paymentCancel: defineEndpoint('POST', '/fund/payment/cancel', {
    body: PaymentCancelSchema,
    response: z.object({ success: z.literal(true) }),
  }),
  /** 收款单流水（2026-10-15 页面化：全店流水 + 筛选；列表/详情抽屉/开单页回填共用） */
  paymentList: defineEndpoint('POST', '/fund/payment/list', {
    body: PaymentListQuerySchema,
    response: PageResultSchema(PaymentDtoSchema).extend({
      /** 表尾合计（当前筛选全量，非当前页）：笔数/收款/退款/优惠 + 按方式日结段
       *  （方式文本为 label，仅正收款方向；前端 summary 透传全量段） */
      totals: z.array(z.object({ label: z.string(), value: z.string() })).optional(),
    }),
  }),
  paymentDetail: defineEndpoint('POST', '/fund/payment/detail', {
    body: PaymentIdSchema,
    response: PaymentDtoSchema,
  }),
  /** 客户往来账：余额 + 赊账单 FIFO 推定 + 时序（抽屉资金区/开单页欠款参考区共用） */
  customerLedger: defineEndpoint('POST', '/fund/customer-ledger', {
    body: FundLedgerQuerySchema,
    response: FundLedgerDtoSchema,
  }),
  /** 客户对账单（期间对账打印；fund.view） */
  customerStatement: defineEndpoint('POST', '/fund/customer-statement', {
    body: FundStatementQuerySchema,
    response: FundStatementDtoSchema,
  }),

  // ---------------- 期初欠款（仅管理员 fund.opening） ----------------

  /** 录期初欠款（QC 单号，只增不改、作废留痕） */
  openingCreate: defineEndpoint('POST', '/fund/opening/create', {
    body: OpeningDebtCreateSchema,
    response: OpeningDebtDtoSchema,
  }),
  /** 作废期初（管理员）：留痕不删，余额随之回滚 */
  openingCancel: defineEndpoint('POST', '/fund/opening/cancel', {
    body: OpeningDebtCancelSchema,
    response: z.object({ success: z.literal(true) }),
  }),
  /** 按客户的期初欠款记录（客户抽屉期初子区） */
  openingList: defineEndpoint('POST', '/fund/opening/list', {
    body: OpeningDebtListQuerySchema,
    response: z.object({ list: z.array(OpeningDebtDtoSchema) }),
  }),
};
