import { z } from 'zod';
import { MAX_DISCOUNT_RATE, MIN_DISCOUNT_RATE, type MoneyScale } from './money-core/constants.js';
import { isCanonicalMoneyText, isMoneyTextInRange, isMoneyTextShape } from './money-core/shape.js';
import { MoneyDecimal } from './money-core/engine.js';

export {
  MAX_MONEY_2,
  MAX_MONEY_4,
  MIN_DISCOUNT_RATE,
  MAX_DISCOUNT_RATE,
  TAX_RATE_OPTIONS,
  DEFAULT_TAX_RATE,
} from './money-core/constants.js';
export type { MoneyScale, TaxRate } from './money-core/constants.js';
export { isMoneyTextInRange, isMoneyTextShape, isCanonicalMoneyText } from './money-core/shape.js';

export const moneySchema = (msg = '金额必须是最多两位小数的数字文本（不能为负）') =>
  z
    .string({ error: '金额必须为字符串文本（禁止 number 类型）' })
    .refine((v) => isMoneyTextShape(v, 2), msg)
    .refine((v) => !v.startsWith('-'), '金额不能为负')
    .refine((v) => isMoneyTextInRange(v, 2), '金额超出允许范围');

export const signedMoneySchema = (msg = '金额必须是最多两位小数的数字文本') =>
  z
    .string({ error: '金额必须为字符串文本（禁止 number 类型）' })
    .refine((v) => isMoneyTextShape(v, 2), msg)
    .refine((v) => isMoneyTextInRange(v, 2), '金额超出允许范围');

export const quantitySchema = (msg = '数量必须是最多两位小数的数字文本') =>
  z
    .string({ error: '数量必须为字符串文本（禁止 number 类型）' })
    .refine((v) => isMoneyTextShape(v, 2), msg)
    .refine((v) => isMoneyTextInRange(v, 2), '数量超出允许范围');

function isRateText(value: string, min: string | number, max: string | number): boolean {
  if (!isMoneyTextShape(value, 2) || value.startsWith('-')) return false;
  const d = new MoneyDecimal(value);
  return d.gte(min) && d.lte(max);
}

export const discountRateSchema = (msg = '折扣率必须是最多两位小数的数字文本') =>
  z
    .string({ error: '折扣率必须为字符串文本（禁止 number 类型）' })
    .refine((v) => isRateText(v, MIN_DISCOUNT_RATE, MAX_DISCOUNT_RATE), msg);

export const taxRateSchema = (msg = '税率必须是最多两位小数的数字文本') =>
  z
    .string({ error: '税率必须为字符串文本（禁止 number 类型）' })
    .refine((v) => isRateText(v, '0', '100'), msg);

function canonicalDto(scale: MoneyScale, msg: string) {
  return z.string().refine((v) => isCanonicalMoneyText(v, scale), msg);
}

export const moneyDtoSchema = (msg = '金额文本必须为两位小数字符串') =>
  canonicalDto(2, msg).refine((v) => !v.startsWith('-'), '金额不能为负');

export const signedMoneyDtoSchema = (msg = '金额文本必须为两位小数字符串') =>
  canonicalDto(2, msg);

export const quantityDtoSchema = (msg = '数量文本必须为两位小数字符串') =>
  canonicalDto(2, msg);

export const costDtoSchema = (msg = '成本文本必须为四位小数字符串') =>
  canonicalDto(4, msg);

export const discountRateDtoSchema = (msg = '折扣率文本必须为两位小数字符串') =>
  canonicalDto(2, msg).refine((v) => isRateText(v, MIN_DISCOUNT_RATE, MAX_DISCOUNT_RATE), msg);

export const taxRateDtoSchema = (msg = '税率文本必须为两位小数字符串') =>
  canonicalDto(2, msg).refine((v) => isRateText(v, '0', '100'), msg);
