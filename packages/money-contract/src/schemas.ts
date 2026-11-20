import { z } from 'zod';
import {
  DISCOUNT_RATE_MIN_TEXT,
  cmpMoney,
  exactMoney,
  exactQuantity,
  isMoneyError,
  rateText,
} from '@butler/money-kernel';

function isNegativeZeroText(value: string): boolean {
  return /^-0+(\.0+)?$/.test(value);
}

function isMoneyText(value: unknown): boolean {
  if (typeof value !== 'string' || value.startsWith('-')) return false;
  try {
    exactMoney(value);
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
    exactQuantity(value);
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
    const rate = rateText(value);
    if (discount && cmpMoney(rate, DISCOUNT_RATE_MIN_TEXT) < 0) return false;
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
    .refine(isMoneyText, msg);
}

export function quantityInputSchema(msg = '数量必须是 ≤2 位小数且范围内的十进制文本') {
  return z.string({ error: '数量必须为字符串文本（禁止 number）' }).refine(isQuantityText, msg);
}

export function discountRateInputSchema(msg = '折扣率须为 0.01–100 的百分比文本（最多两位小数）') {
  return z.string({ error: '折扣率必须为字符串文本（禁止 number）' }).refine((value) => isRateText(value, true), msg);
}

export function taxRateInputSchema(msg = '税率须为 0–100 的百分比文本（最多两位小数）') {
  return z.string({ error: '税率必须为字符串文本（禁止 number）' }).refine((value) => isRateText(value, false), msg);
}
