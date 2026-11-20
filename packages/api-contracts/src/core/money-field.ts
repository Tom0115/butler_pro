import { z } from 'zod';
import { cmpMoney, exactMoney, exactQuantity, isMoneyError, rateText } from '@butler/money-kernel';

export const MONEY_MAX_TEXT = '9999999999.99';
export const RATE_MIN_TEXT = '0.00';
export const RATE_MAX_TEXT = '100.00';
export const DISCOUNT_RATE_MIN_TEXT = '0.01';
export const DISCOUNT_RATE_MAX_TEXT = '100.00';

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

function isCanonicalMoney(value: unknown): boolean {
  if (typeof value !== 'string' || value.startsWith('-')) return false;
  try {
    return exactMoney(value) === value;
  } catch (error) {
    if (isMoneyError(error)) return false;
    throw error;
  }
}

function isCanonicalQuantity(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  try {
    return exactQuantity(value) === value;
  } catch (error) {
    if (isMoneyError(error)) return false;
    throw error;
  }
}

function isCanonicalRate(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  try {
    return rateText(value) === value;
  } catch (error) {
    if (isMoneyError(error)) return false;
    throw error;
  }
}

export function moneyDtoSchema(msg = '金额文本必须是规范的两位小数（如 "12.30"）') {
  return z.string({ error: '金额必须为字符串文本（禁止 number）' }).refine(isCanonicalMoney, msg);
}

export function quantityDtoSchema(msg = '数量文本必须是规范的两位小数') {
  return z.string({ error: '数量必须为字符串文本（禁止 number）' }).refine(isCanonicalQuantity, msg);
}

function isCanonicalDiscountRate(value: unknown): boolean {
  if (!isCanonicalRate(value)) return false;
  return cmpMoney(value as string, DISCOUNT_RATE_MIN_TEXT) >= 0;
}

export function discountRateDtoSchema(msg = '折扣率文本必须是规范的两位小数（0.01–100）') {
  return z.string({ error: '折扣率必须为字符串文本（禁止 number）' }).refine(isCanonicalDiscountRate, msg);
}

export function taxRateDtoSchema(msg = '税率文本必须是规范的两位小数（0–100）') {
  return z.string({ error: '税率必须为字符串文本（禁止 number）' }).refine(isCanonicalRate, msg);
}
