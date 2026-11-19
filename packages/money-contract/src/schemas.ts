import { z } from 'zod';
import { MIN_DISCOUNT_RATIO, Money, Quantity, Rate } from '@butler/money-kernel';

function isMoneyText(value: unknown, signed: boolean): boolean {
  if (typeof value !== 'string') return false;
  if (!signed && value.startsWith('-')) return false;
  try {
    Money.from(value);
    return true;
  } catch {
    return false;
  }
}

function isQuantityText(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  try {
    Quantity.from(value);
    return true;
  } catch {
    return false;
  }
}

function isRateText(value: unknown, discount: boolean): boolean {
  if (typeof value !== 'string') return false;
  try {
    const rate = Rate.percent(value);
    if (discount && rate.toRatio().lt(MIN_DISCOUNT_RATIO)) return false;
    return true;
  } catch {
    return false;
  }
}

export function moneyInputSchema() {
  return z
    .string({ error: '金额必须为字符串文本（禁止 number）' })
    .refine((value) => isMoneyText(value, false), '金额必须是 ≤2 位小数、非负且在范围内的十进制文本');
}

export function signedMoneyInputSchema() {
  return z
    .string({ error: '金额必须为字符串文本（禁止 number）' })
    .refine((value) => isMoneyText(value, true), '金额必须是 ≤2 位小数且范围内的十进制文本');
}

export function quantityInputSchema() {
  return z
    .string({ error: '数量必须为字符串文本（禁止 number）' })
    .refine(isQuantityText, '数量必须是 ≤2 位小数且范围内的十进制文本');
}

export function discountRateInputSchema() {
  return z
    .string({ error: '折扣率必须为字符串文本（禁止 number）' })
    .refine((value) => isRateText(value, true), '折扣率须为 0.01–100 的百分比文本（最多两位小数）');
}

export function taxRateInputSchema() {
  return z
    .string({ error: '税率必须为字符串文本（禁止 number）' })
    .refine((value) => isRateText(value, false), '税率须为 0–100 的百分比文本（最多两位小数）');
}
