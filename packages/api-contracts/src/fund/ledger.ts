import { z } from 'zod';
import { defineEndpoint } from '../core/endpoint.js';
import { moneyDtoSchema, signedMoneyDtoSchema } from '../core/money.js';
import { idField } from '../core/number-field.js';

// ---------------- 客户往来账（余额 + FIFO 推定 + 时序） ----------------

export const FundLedgerQuerySchema = z.object({
  customerId: idField(),
});
export type FundLedgerQuery = z.infer<typeof FundLedgerQuerySchema>;

/** 赊账单的 FIFO 推定收款状态（纯展示推导零存储；余额才是权威数字） */
export const FundOrderStatusSchema = z.object({
  id: idField(),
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
  customerId: idField(),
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

export type FundLedgerDto = z.infer<typeof FundLedgerDtoSchema>;

// ---------------- 端点 ----------------

export const ledgerContracts = {
    customerLedger: defineEndpoint('POST', '/fund/customer-ledger', {
      body: FundLedgerQuerySchema,
      response: FundLedgerDtoSchema,
    }),
};
