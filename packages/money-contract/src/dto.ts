import { z } from 'zod';
import { isMoneyError, MIN_DISCOUNT_RATIO, Money, Quantity, Rate } from '@butler/money-kernel';

function isCanonicalMoney(value: unknown, signed: boolean): boolean {
  if (typeof value !== 'string') return false;
  try {
    const text = Money.from(value).toWire();
    return text === value && (signed || !value.startsWith('-'));
  } catch (error) {
    if (isMoneyError(error)) return false;
    throw error;
  }
}

function isCanonicalQuantity(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  try {
    return Quantity.from(value).toWire() === value;
  } catch (error) {
    if (isMoneyError(error)) return false;
    throw error;
  }
}

function isCanonicalRate(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  try {
    return Rate.percent(value).toWire() === value;
  } catch (error) {
    if (isMoneyError(error)) return false;
    throw error;
  }
}

export function moneyDtoSchema(msg = '金额文本必须是规范的两位小数（如 "12.30"）') {
  return z.string({ error: '金额必须为字符串文本（禁止 number）' }).refine((value) => isCanonicalMoney(value, false), msg);
}

export function signedMoneyDtoSchema(msg = '金额文本必须是规范的两位小数') {
  return z.string({ error: '金额必须为字符串文本（禁止 number）' }).refine((value) => isCanonicalMoney(value, true), msg);
}

export function quantityDtoSchema(msg = '数量文本必须是规范的两位小数') {
  return z.string({ error: '数量必须为字符串文本（禁止 number）' }).refine(isCanonicalQuantity, msg);
}

export function positiveQuantityDtoSchema(msg = '数量文本必须是非负的规范两位小数') {
  return z
    .string({ error: '数量必须为字符串文本（禁止 number）' })
    .refine((value) => !value.startsWith('-') && isCanonicalQuantity(value), msg);
}

export function rateDtoSchema(msg = '费率文本必须是规范的两位小数（如 "13.00"）') {
  return z.string({ error: '费率必须为字符串文本（禁止 number）' }).refine(isCanonicalRate, msg);
}

function isCanonicalDiscountRate(value: unknown): boolean {
  if (!isCanonicalRate(value)) return false;
  try {
    return Rate.percent(value as string).toRatio().gte(MIN_DISCOUNT_RATIO);
  } catch (error) {
    if (isMoneyError(error)) return false;
    throw error;
  }
}

export function discountRateDtoSchema(msg = '折扣率文本必须是规范的两位小数（0.01–100）') {
  return z.string({ error: '折扣率必须为字符串文本（禁止 number）' }).refine(isCanonicalDiscountRate, msg);
}

export function taxRateDtoSchema(msg = '税率文本必须是规范的两位小数（0–100）') {
  return z.string({ error: '税率必须为字符串文本（禁止 number）' }).refine(isCanonicalRate, msg);
}
