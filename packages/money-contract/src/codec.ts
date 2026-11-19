import { Money, MoneyError, Quantity, Rate } from '@butler/money-kernel';
import { isMoneyError, toWireViolation, type WireResult } from './wire-errors.js';

function requireText(value: unknown, label: string): string {
  if (typeof value !== 'string') {
    throw new MoneyError('INVALID_DECIMAL', label + '必须为十进制文本', { inputType: typeof value });
  }
  return value;
}

export function parseMoney(value: string): Money {
  return Money.from(requireText(value, '金额'));
}

export function parseQuantity(value: string): Quantity {
  return Quantity.from(requireText(value, '数量'));
}

export function parseRate(value: string): Rate {
  return Rate.percent(requireText(value, '费率'));
}

export function safeParseMoney(value: unknown): WireResult<Money> {
  return attempt(() => Money.from(requireText(value, '金额')));
}

export function safeParseQuantity(value: unknown): WireResult<Quantity> {
  return attempt(() => Quantity.from(requireText(value, '数量')));
}

export function safeParseRate(value: unknown): WireResult<Rate> {
  return attempt(() => Rate.percent(requireText(value, '费率')));
}

export function serializeMoney(value: Money): string {
  return value.toWire();
}

export function serializeQuantity(value: Quantity): string {
  return value.toWire();
}

export function serializeRate(value: Rate): string {
  return value.toWire();
}

function attempt<T>(fn: () => T): WireResult<T> {
  try {
    return { ok: true, value: fn() };
  } catch (error) {
    if (isMoneyError(error)) return { ok: false, error: toWireViolation(error) };
    throw error;
  }
}
