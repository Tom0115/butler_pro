import { z } from 'zod';
import { exactMoney, exactQuantity, exactRate, isMoneyError } from '@butler/money-kernel';

export {
  DISCOUNT_RATE_MAX_TEXT,
  DISCOUNT_RATE_MIN_TEXT,
  MONEY_MAX_TEXT,
  RATE_MAX_TEXT,
  RATE_MIN_TEXT,
} from '@butler/money-kernel';

function isNonNegativeText(value: string): boolean {
  return !value.startsWith('-');
}

function isNegativeZeroText(value: string): boolean {
  return /^-0+(\.0+)?$/.test(value);
}

function isZeroText(value: string): boolean {
  return /^0+(\.0+)?$/.test(value);
}

function kernelAccepts(value: string, run: (text: string) => void): boolean {
  try {
    run(value);
    return true;
  } catch (error) {
    if (isMoneyError(error)) return false;
    throw error;
  }
}

function isCanonicalText(value: string, exact: (text: string) => string): boolean {
  try {
    return exact(value) === value;
  } catch (error) {
    if (isMoneyError(error)) return false;
    throw error;
  }
}

function isMoneyInputText(value: string): boolean {
  return kernelAccepts(value, exactMoney);
}

function isQuantityInputText(value: string): boolean {
  return !isNegativeZeroText(value) && kernelAccepts(value, exactQuantity);
}

function isRateInputText(value: string): boolean {
  return kernelAccepts(value, exactRate);
}

function isCanonicalMoneyText(value: string): boolean {
  return isNonNegativeText(value) && isCanonicalText(value, exactMoney);
}

function isCanonicalQuantityText(value: string): boolean {
  return isCanonicalText(value, exactQuantity);
}

function isCanonicalRateText(value: string): boolean {
  return isCanonicalText(value, exactRate);
}

function labelStringSchema(label: string) {
  return z.string({ error: `${label}必须为字符串文本（禁止 number）` });
}

function rateInputSchema(label: string) {
  return labelStringSchema(label)
    .refine(isNonNegativeText, `${label}不能为负`)
    .refine(isRateInputText, `${label}须为 0–100 的百分比文本（最多两位小数）`);
}

function canonicalDtoSchema(label: string, isCanonical: (value: string) => boolean, note: string) {
  return labelStringSchema(label).refine(isCanonical, `${label}文本必须是规范的两位小数${note}`);
}

export function moneyInputSchema(label = '金额') {
  return labelStringSchema(label)
    .refine(isNonNegativeText, `${label}不能为负`)
    .refine(isMoneyInputText, `${label}必须是 ≤2 位小数且在范围内的十进制文本`);
}

export function quantityInputSchema(label = '数量') {
  return labelStringSchema(label).refine(isQuantityInputText, `${label}必须是 ≤2 位小数且在范围内的十进制文本`);
}

export function nonNegativeQuantityInputSchema(label: string) {
  return quantityInputSchema(label).refine(isNonNegativeText, `${label}不能为负`);
}

export function positiveQuantityInputSchema(label = '数量') {
  return quantityInputSchema(label)
    .refine(isNonNegativeText, `${label}不能为负`)
    .refine((value) => !isZeroText(value), `${label}须大于 0`);
}

export function nonZeroQuantityInputSchema(label = '数量') {
  return quantityInputSchema(label).refine(
    (value) => !isZeroText(value) && !isNegativeZeroText(value),
    `${label}不能为 0`,
  );
}

export function discountRateInputSchema() {
  return rateInputSchema('折扣率');
}

export function taxRateInputSchema() {
  return rateInputSchema('税率');
}

export function moneyDtoSchema() {
  return canonicalDtoSchema('金额', isCanonicalMoneyText, '（如 "12.30"）');
}

export function quantityDtoSchema() {
  return canonicalDtoSchema('数量', isCanonicalQuantityText, '');
}

export function discountRateDtoSchema() {
  return canonicalDtoSchema('折扣率', isCanonicalRateText, '（0–100）');
}

export function taxRateDtoSchema() {
  return canonicalDtoSchema('税率', isCanonicalRateText, '（0–100）');
}
