import { z } from 'zod';
import { assertDiscountRate, assertTaxRate, exactMoney, exactQuantity, exactRate, isMoneyError } from '@butler/money-kernel';

export {
  DISCOUNT_RATE_MAX_TEXT,
  DISCOUNT_RATE_MIN_TEXT,
  MONEY_MAX_TEXT,
  RATE_MAX_TEXT,
  RATE_MIN_TEXT,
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

// 折扣率输入谓词：负号文本拒收 + 公式层同源域校验（位数 + 0.01–100）
function isDiscountRateText(value: unknown): boolean {
  if (typeof value !== 'string' || value.startsWith('-')) return false;
  try {
    assertDiscountRate(value as string);
    return true;
  } catch (error) {
    if (isMoneyError(error)) return false;
    throw error;
  }
}

// 税率输入谓词：负号文本拒收（'-0.00' 值等 0，须按文本形态拒）+ 公式层同源域校验（位数 + 0–100）
function isTaxRateText(value: unknown): boolean {
  if (typeof value !== 'string' || value.startsWith('-')) return false;
  try {
    assertTaxRate(value);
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
  return z.string({ error: '折扣率必须为字符串文本（禁止 number）' }).refine(isDiscountRateText, msg);
}

export function taxRateInputSchema(msg = '税率须为 0–100 的百分比文本（最多两位小数）') {
  return z.string({ error: '税率必须为字符串文本（禁止 number）' }).refine(isTaxRateText, msg);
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

// 税率 canonical 谓词：合法税率且已是 canonical 两位文本（绝不归一）
function isCanonicalTaxRate(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  try {
    return exactRate(value) === value;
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

// 折扣率 canonical 谓词：合法折扣率（0.01–100，公式层同源）且已是 canonical 两位文本（绝不归一）
function isCanonicalDiscountRate(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  try {
    assertDiscountRate(value);
    return exactRate(value) === value;
  } catch (error) {
    if (isMoneyError(error)) return false;
    throw error;
  }
}

export function discountRateDtoSchema(msg = '折扣率文本必须是规范的两位小数（0.01–100）') {
  return z.string({ error: '折扣率必须为字符串文本（禁止 number）' }).refine(isCanonicalDiscountRate, msg);
}

export function taxRateDtoSchema(msg = '税率文本必须是规范的两位小数（0–100）') {
  return z.string({ error: '税率必须为字符串文本（禁止 number）' }).refine(isCanonicalTaxRate, msg);
}
