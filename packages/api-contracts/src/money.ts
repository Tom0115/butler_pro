import { z } from 'zod';
import {
  isCanonicalMoneyText,
  isMoneyTextInRange,
  isMoneyTextShape,
  MAX_DISCOUNT_RATE,
  MIN_DISCOUNT_RATE,
  type MoneyScale,
  TAX_RATE_OPTIONS,
} from '@butler/money-core';

// ---------------------------------------------------------------------------
// 金额契约层（唯一事实源）：Zod Schema 工厂。
// - 常量（MAX_MONEY_2/4、折扣率范围）与形态谓词的唯一实现在 @butler/money-core
//   （2026-09-20 下沉：与 server/client 计算内核同包，防前后端口径漂移），
//   此处再导出保持契约面稳定，历史消费方 import 路径不变
// - 输入（请求）：必须为字符串文本（1~2 位小数均可，如 "12.3"/"6"），number 一律拒绝
//   （2026-09-06 strict string 收紧：前端 stringMode / Excel 导入归一已全量落地，
//   number 容差归一的迁移期使命结束——留着只会掩盖前端漏改）
// - 输出（响应）：严格 canonical（如 "12.00"），确保前端格式一致
// - 服务端计算用 Decimal（money-core 内核），本模块只做纯字符串校验（零浮点）
// ---------------------------------------------------------------------------

// 金额常量与形态谓词：契约面出口（server/client 均可直接从 money-core 导入）
export {
  MAX_MONEY_2,
  MAX_MONEY_4,
  MIN_DISCOUNT_RATE,
  MAX_DISCOUNT_RATE,
  TAX_RATE_OPTIONS,
  DEFAULT_TAX_RATE,
  isMoneyTextInRange,
  isMoneyTextShape,
  isCanonicalMoneyText,
} from '@butler/money-core';
export type { MoneyScale, TaxRate } from '@butler/money-core';

// 非负金额（元，decimal(12,2)）：价格、金额、运费、收付金额等
export const moneySchema = (msg = '金额必须是最多两位小数的数字文本（不能为负）') =>
  z
    .string({ error: '金额必须为字符串文本（禁止 number 类型）' })
    .refine((v) => isMoneyTextShape(v, 2), msg)
    .refine((v) => !v.startsWith('-'), '金额不能为负')
    .refine((v) => isMoneyTextInRange(v, 2), '金额超出允许范围');

// 带符号金额：期初往来余额、盘点差异等（负 = 预付/多收/盘亏）
export const signedMoneySchema = (msg = '金额必须是最多两位小数的数字文本') =>
  z
    .string({ error: '金额必须为字符串文本（禁止 number 类型）' })
    .refine((v) => isMoneyTextShape(v, 2), msg)
    .refine((v) => isMoneyTextInRange(v, 2), '金额超出允许范围');

// 数量（decimal(12,2)，语义独立于金额：计量值会累加进库存）：口径与金额一致
export const quantitySchema = signedMoneySchema;

// 折扣率（number）：百分比 0.01~100，最多两位小数。
// 范围常量与 money-core applyDiscountRate 共用事实源。
// 注意：不用 normalizeMoneyInput（z.number() 需保持 number 类型）
export const discountRateSchema = () =>
  z
    .number()
    .min(MIN_DISCOUNT_RATE, '折扣率不合法')
    .max(MAX_DISCOUNT_RATE, '折扣率不合法')
    .refine((v) => /^\d+(\.\d{1,2})?$/.test(String(v)), '最多两位小数');

// 税率（number，不含税价口径）：法定枚举 13/9/6/3/1/0（0 = 免税）。
// 枚举唯一事实源 = money-core TAX_RATE_OPTIONS；内核 taxOf 只做范围护栏，
// 枚举合法性在此处把关（输入端拒绝，非枚举值不允许静默归一）
export const taxRateSchema = () =>
  z
    .number({ error: '税率必须为数字' })
    .refine(
      (v) => (TAX_RATE_OPTIONS as readonly number[]).includes(v),
      `税率必须是 ${TAX_RATE_OPTIONS.join('/')} 之一`,
    );

// ---------------------------------------------------------------------------
// 响应体 DTO 工厂（严格：只接受 canonical 固定位数文本，不归一）
// ---------------------------------------------------------------------------

// canonical DTO 公共件：形态 + -0 拒绝 + 值域，规则全部来自 isCanonicalMoneyText
function canonicalDto(scale: MoneyScale, msg: string) {
  return z.string().refine((v) => isCanonicalMoneyText(v, scale), msg);
}

// 非负金额 DTO：固定两位小数文本
export const moneyDtoSchema = (msg = '金额文本必须为两位小数字符串') =>
  canonicalDto(2, msg).refine((v) => !v.startsWith('-'), '金额不能为负');

// 带符号金额 DTO：固定两位小数文本
export const signedMoneyDtoSchema = (msg = '金额文本必须为两位小数字符串') =>
  canonicalDto(2, msg);

// 数量 DTO：固定两位小数文本（可负：盘点差异等）
export const quantityDtoSchema = signedMoneyDtoSchema;

// 成本/均价 DTO：固定四位小数文本
export const costDtoSchema = (msg = '成本文本必须为四位小数字符串') =>
  canonicalDto(4, msg);
