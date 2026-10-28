import { z } from 'zod';
import { defineEndpoint } from '../core/endpoint.js';
import { dateString } from '../core/date-field.js';
import { moneyDtoSchema, moneySchema } from '../core/money.js';
import { nullableTextField } from '../core/text-field.js';
// 期初欠款与收款单共用同一套状态枚举实例（都是资金域单据的 completed/cancelled），
// 各写一份 z.enum 会在某天只改一处时静默漂移（铁律 94）。方向单一，不构成循环。
import { paymentStatusSchema } from './payment.js';
import { idField } from '../core/number-field.js';

export const OPENING_DEBT_STATUS = {
  COMPLETED: 'completed',
  CANCELLED: 'cancelled',
} as const;

export type OpeningDebtStatus = (typeof OPENING_DEBT_STATUS)[keyof typeof OPENING_DEBT_STATUS];

export const OpeningDebtDtoSchema = z.object({
  id: idField(),
  debtNo: z.string(),
  customerId: idField(),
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
  customerId: idField(),
  amount: moneySchema('期初欠款必须是数字').refine((v) => Number(v) > 0, '期初欠款须大于 0'),
  debtDate: dateString,
  remark: nullableTextField('备注', 200).default(null),
});
export type OpeningDebtCreateDto = z.infer<typeof OpeningDebtCreateSchema>;

export const OpeningDebtCancelSchema = z.object({
  id: idField(),
  cancelReason: nullableTextField('作废原因', 200).default(null),
});
export type OpeningDebtCancelDto = z.infer<typeof OpeningDebtCancelSchema>;

export const OpeningDebtListQuerySchema = z.object({
  customerId: idField(),
});
export type OpeningDebtListQuery = z.infer<typeof OpeningDebtListQuerySchema>;

// ---------------- 端点 ----------------

export const openingContracts = {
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
