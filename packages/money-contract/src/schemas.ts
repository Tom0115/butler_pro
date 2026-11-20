import { z } from 'zod';
import { isMoneyError, MIN_DISCOUNT_RATIO, Money, Quantity, Rate } from '@butler/money-kernel';

function isNegativeZeroText(value: string): boolean {
  return /^-0+(\.0+)?$/.test(value);
}

function isMoneyText(value: unknown, signed: boolean): boolean {
  if (typeof value !== 'string') return false;
  if (!signed && value.startsWith('-')) return false;
  if (signed && isNegativeZeroText(value)) return false;
  try {
    Money.from(value);
    return true;
  } catch (error) {
    if (isMoneyError(error)) return false;
    throw error;
  }
}

function isQuantityText(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  if (isNegativeZeroText(value)) return false;
  try {
    Quantity.from(value);
    return true;
  } catch (error) {
    if (isMoneyError(error)) return false;
    throw error;
  }
}

function isRateText(value: unknown, discount: boolean): boolean {
  if (typeof value !== 'string') return false;
  if (value.startsWith('-')) return false;
  try {
    const rate = Rate.percent(value);
    if (discount && rate.toRatio().lt(MIN_DISCOUNT_RATIO)) return false;
    return true;
  } catch (error) {
    if (isMoneyError(error)) return false;
    throw error;
  }
}

export function moneyInputSchema(msg = '金额必须是 ≤2 位小数、非负且在范围内的十进制文本') {
  return z
    .string({ error: '金额必须为字符串文本（禁止 number）' })
    .refine((value) => !value.startsWith('-'), '金额不能为负')
    .refine((value) => isMoneyText(value, false), msg);
}

export function signedMoneyInputSchema(msg = '金额必须是 ≤2 位小数且范围内的十进制文本') {
  return z.string({ error: '金额必须为字符串文本（禁止 number）' }).refine((value) => isMoneyText(value, true), msg);
}

export function quantityInputSchema(msg = '数量必须是 ≤2 位小数且范围内的十进制文本') {
  return z.string({ error: '数量必须为字符串文本（禁止 number）' }).refine(isQuantityText, msg);
}

export function positiveQuantityInputSchema(msg = '数量必须是非负、≤2 位小数的十进制文本') {
  return z
    .string({ error: '数量必须为字符串文本（禁止 number）' })
    .refine((value) => !value.startsWith('-') && isQuantityText(value), msg);
}

export function discountRateInputSchema(msg = '折扣率须为 0.01–100 的百分比文本（最多两位小数）') {
  return z.string({ error: '折扣率必须为字符串文本（禁止 number）' }).refine((value) => isRateText(value, true), msg);
}

export function taxRateInputSchema(msg = '税率须为 0–100 的百分比文本（最多两位小数）') {
  return z.string({ error: '税率必须为字符串文本（禁止 number）' }).refine((value) => isRateText(value, false), msg);
}
