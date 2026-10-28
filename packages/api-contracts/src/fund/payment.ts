import { z } from 'zod';
import { defineEndpoint, PageQuerySchema, PageResultSchema } from '../core/endpoint.js';
import { dateString, refineDateWindow } from '../core/date-field.js';
import { moneyDtoSchema, moneySchema, signedMoneyDtoSchema, signedMoneySchema } from '../core/money.js';
import { nullableTextField, searchKeyword } from '../core/text-field.js';
import { idField, optionalIdField, versionField } from '../core/number-field.js';

export const PAYMENT_STATUS = {
  COMPLETED: 'completed',
  CANCELLED: 'cancelled',
} as const;

export type PaymentStatus = (typeof PAYMENT_STATUS)[keyof typeof PAYMENT_STATUS];

export const PAYMENT_STATUS_NAMES: Record<PaymentStatus, string> = {
  completed: '有效',
  cancelled: '已作废',
};

// 状态 wire 枚举只此一份（裸字面量归位域常量）：收款单/期初欠款 DTO 引用同一实例，
// 故对 opening.ts 导出（同域内的单一来源，不是对外契约面）
export const paymentStatusSchema = z.enum([PAYMENT_STATUS.COMPLETED, PAYMENT_STATUS.CANCELLED]);

// ---------------- 收款单 DTO / 输入 ----------------

export const PaymentDtoSchema = z.object({
  id: idField(),
  paymentNo: z.string(),
  customerId: idField(),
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
  version: versionField(),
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
    customerId: idField(),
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
    id: idField(),
    customerId: idField(),
    amount: signedMoneySchema('收款金额必须是数字'),
    // 优惠参与金额恒等式：服务层是 moneyText(dto.writeOffAmount ?? '0')，漏传即按 0 入账。
    // 这里保持 .default(null)（不收 optional）——真漏传时宁可显式记为 0，也不让 undefined
    // 带着"可能是没改"的歧义流进金额计算
    writeOffAmount: moneySchema('优惠金额必须是数字').nullable().default(null),
    paymentDate: dateString,
    method: nullableTextField('收款方式', 50).optional(),
    remark: nullableTextField('备注', 200).optional(),
    /** 并发令牌（2026-10-21）：详情读到的 version 原样回传 */
    expectedVersion: versionField({ minMessage: '缺少版本信息' }),
  })
  .refine(paymentAmountComboRefine, '收款金额与优惠不能同时为 0；退款单不可带优惠');
export type PaymentUpdateDto = z.infer<typeof PaymentUpdateSchema>;

export const PaymentCancelSchema = z.object({
  id: idField(),
  cancelReason: nullableTextField('作废原因', 200).default(null),
});
export type PaymentCancelDto = z.infer<typeof PaymentCancelSchema>;

export const PaymentIdSchema = z.object({ id: idField() });
export type PaymentIdDto = z.infer<typeof PaymentIdSchema>;

/** 收款单流水分页（2026-10-15 页面化：全店流水；customerId 可选按客户过滤） */
export const PaymentListQuerySchema = refineDateWindow(
  PageQuerySchema.extend({
    customerId: optionalIdField(),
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

// ---------------- 端点 ----------------

export const paymentContracts = {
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
};
