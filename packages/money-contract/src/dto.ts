import { z } from 'zod';
import { Money, Quantity, Rate } from '@butler/money-kernel';

function isCanonicalMoney(value: unknown, signed: boolean): boolean {
  if (typeof value !== 'string') return false;
  try {
    const text = Money.from(value).toWire();
    return text === value && (signed || !value.startsWith('-'));
  } catch {
    return false;
  }
}

function isCanonicalQuantity(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  try {
    return Quantity.from(value).toWire() === value;
  } catch {
    return false;
  }
}

function isCanonicalRate(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  try {
    return Rate.percent(value).toWire() === value;
  } catch {
    return false;
  }
}

export function moneyDtoSchema() {
  return z.string().refine((value) => isCanonicalMoney(value, false), '金额文本必须是规范的两位小数（如 "12.30"）');
}

export function signedMoneyDtoSchema() {
  return z.string().refine((value) => isCanonicalMoney(value, true), '金额文本必须是规范的两位小数');
}

export function quantityDtoSchema() {
  return z.string().refine(isCanonicalQuantity, '数量文本必须是规范的两位小数');
}

export function rateDtoSchema() {
  return z.string().refine(isCanonicalRate, '费率文本必须是规范的两位小数（如 "13.00"）');
}
