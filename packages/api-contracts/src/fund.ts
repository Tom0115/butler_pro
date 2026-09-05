import { z } from 'zod';
import { defineEndpoint, PageQuerySchema } from './endpoint.js';
import { dateString } from './endpoint.js';
import { SETTLE_METHODS } from './constants.js';
import { moneyDtoSchema, moneySchema, signedMoneyDtoSchema } from './money.js';

// ---------------------------------------------------------------------------
// 资金模块契约（REQUIREMENTS 3.5 / 5.2 末 / E1/E5）：
// 收付款流水可改可删（删除仅管理员），任何变更后重算该往来方全部单据付款状态（FIFO）。
// 应收/应付余额零存储，实时推导（E1）；负余额 = 预付/多付。
// ---------------------------------------------------------------------------

export const FUND_TYPE_NAMES: Record<string, string> = {
  receipt: '收款',
  payment: '付款',
};

const amount = moneySchema;

// ---------------- DTO ----------------

export const PaymentRecordDtoSchema = z.object({
  id: z.number(),
  paymentNo: z.string(),
  type: z.enum(['receipt', 'payment']),
  customerId: z.number().nullable(),
  customerName: z.string().nullable(),
  supplierId: z.number().nullable(),
  supplierName: z.string().nullable(),
  amount: moneyDtoSchema(),
  paymentMethod: z.enum(['cash', 'wechat', 'alipay', 'bank', 'credit']),
  bizDate: z.string(),
  remark: z.string().nullable(),
  creatorName: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type PaymentRecordDto = z.infer<typeof PaymentRecordDtoSchema>;

export const FundBalanceDtoSchema = z.object({
  partyId: z.number(),
  partyName: z.string(),
  openingBalance: signedMoneyDtoSchema(), // 负 = 期初预付/多收
  /** 应收：累计销售（含换出）；应付：累计入库（含运费） */
  accruedTotal: moneyDtoSchema(),
  /** 应收：退回冲减；应付：采购退货冲减 */
  returnTotal: moneyDtoSchema(),
  /** 累计收/付款 */
  paidTotal: moneyDtoSchema(),
  /** 余额 = opening + accrued − return − paid；负数 = 预付/多收 */
  balance: signedMoneyDtoSchema(),
});

export type FundBalanceDto = z.infer<typeof FundBalanceDtoSchema>;

/** 往来下钻流水条目（按时间正序，带滚动余额） */
export const FundFlowItemDtoSchema = z.object({
  date: z.string(),
  kind: z.string(), // 销售出库 / 采购入库 / 销售退货 / 采购退货 / 收款 / 付款 / 期初
  refNo: z.string().nullable(),
  /** 应收 + / 应付 + */
  increase: moneyDtoSchema(),
  /** 应收 - / 应付 - */
  decrease: moneyDtoSchema(),
  balance: signedMoneyDtoSchema(), // 滚动余额，负 = 预付
});

export type FundFlowItemDto = z.infer<typeof FundFlowItemDtoSchema>;

export const FundFlowDtoSchema = z.object({
  openingBalance: signedMoneyDtoSchema(),
  flows: z.array(FundFlowItemDtoSchema),
  closingBalance: signedMoneyDtoSchema(),
});

export type FundFlowDto = z.infer<typeof FundFlowDtoSchema>;

// ---------------- 输入 ----------------

export const PaymentListQuerySchema = PageQuerySchema.extend({
  type: z.enum(['receipt', 'payment']).optional(),
  keyword: z.string().optional(), // 单号 / 客户名 / 供应商名
  startDate: dateString.nullable().default(null), // 业务日期范围（含端点）
  endDate: dateString.nullable().default(null),
});
export type PaymentListQuery = z.infer<typeof PaymentListQuerySchema>;

/** 收付款汇总（与列表同筛选口径，3.5 按支付方式/时间段汇总统计） */
export const PaymentSummaryDtoSchema = z.object({
  totalCount: z.number(),
  totalAmount: moneyDtoSchema(),
  byMethod: z.array(
    z.object({
      paymentMethod: z.string(),
      count: z.number(),
      amount: moneyDtoSchema(),
    }),
  ),
});
export type PaymentSummaryDto = z.infer<typeof PaymentSummaryDtoSchema>;

export const PaymentCreateSchema = z
  .object({
    type: z.enum(['receipt', 'payment']),
    customerId: z.number().int().nullable().default(null),
    supplierId: z.number().int().nullable().default(null),
    amount: amount('金额必须是数字').refine((v) => Number(v) > 0, '金额须大于 0'),
    paymentMethod: z.enum(SETTLE_METHODS),
    bizDate: dateString,
    remark: z.string().max(500).nullable().default(null),
  })
  .refine((v) => (v.type === 'receipt' ? v.customerId != null : v.supplierId != null), {
    message: '收款必须选择客户 / 付款必须选择供应商',
    path: ['customerId'],
  });
export type PaymentCreateDto = z.infer<typeof PaymentCreateSchema>;

export const PaymentUpdateSchema = PaymentCreateSchema.extend({
  id: z.number().int(),
  expectedUpdatedAt: z.string().min(1, '缺少版本信息'),
});
export type PaymentUpdateDto = z.infer<typeof PaymentUpdateSchema>;

export const PaymentDeleteSchema = z.object({ id: z.number().int() });
export type PaymentDeleteDto = z.infer<typeof PaymentDeleteSchema>;

export const ReceivableFlowSchema = z.object({ customerId: z.number().int() });
export const PayableFlowSchema = z.object({ supplierId: z.number().int() });

export const fundContracts = {
  paymentList: defineEndpoint('POST', '/fund/payment/list', {
    body: PaymentListQuerySchema,
    response: z.object({
      list: z.array(PaymentRecordDtoSchema),
      total: z.number(),
      summary: PaymentSummaryDtoSchema,
    }),
  }),
  paymentCreate: defineEndpoint('POST', '/fund/payment/create', {
    body: PaymentCreateSchema,
    response: z.object({ paymentNo: z.string() }),
  }),
  paymentUpdate: defineEndpoint('POST', '/fund/payment/update', {
    body: PaymentUpdateSchema,
    response: z.object({ success: z.literal(true) }),
  }),
  /** 删除仅管理员（E4） */
  paymentDelete: defineEndpoint('POST', '/fund/payment/delete', {
    body: PaymentDeleteSchema,
    response: z.object({ success: z.literal(true) }),
  }),
  /** 应收账款：客户余额列表（实时推导） */
  receivableList: defineEndpoint('POST', '/fund/receivable/list', {
    body: z.object({ keyword: z.string().optional() }),
    response: z.object({ list: z.array(FundBalanceDtoSchema) }),
  }),
  /** 应付账款：供应商余额列表（实时推导） */
  payableList: defineEndpoint('POST', '/fund/payable/list', {
    body: z.object({ keyword: z.string().optional() }),
    response: z.object({ list: z.array(FundBalanceDtoSchema) }),
  }),
  /** 往来下钻：按时间正序流水 + 滚动余额 */
  receivableFlow: defineEndpoint('POST', '/fund/receivable/flow', {
    body: ReceivableFlowSchema,
    response: FundFlowDtoSchema,
  }),
  payableFlow: defineEndpoint('POST', '/fund/payable/flow', {
    body: PayableFlowSchema,
    response: FundFlowDtoSchema,
  }),
};
