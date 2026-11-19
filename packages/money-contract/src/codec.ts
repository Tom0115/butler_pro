import { Money, MoneyError, Quantity, Rate } from '@butler/money-kernel';
import { isMoneyError, toWireViolation, violationOf, type WireResult } from './wire-errors.js';

// parse*：面向已校验的内部数据（非法即抛 MoneyError，编程误用）；用户输入请用 safeParse*/schema
// codec 只做“类型/格式转换”；金额正负、折扣率下限等业务值域由 schemas 负责
function assertText(value: unknown, label: string): string {
  if (typeof value !== 'string') {
    throw new MoneyError('INVALID_DECIMAL', label + '必须为十进制文本', { inputType: typeof value });
  }
  return value;
}

function textResult(value: unknown, label: string): WireResult<string> {
  if (typeof value !== 'string') {
    return { ok: false, error: violationOf('INVALID_DECIMAL', label + '必须为十进制文本', { inputType: typeof value }) };
  }
  return { ok: true, value };
}

export function parseMoney(value: string): Money {
  return Money.from(assertText(value, '金额'));
}

export function parseQuantity(value: string): Quantity {
  return Quantity.from(assertText(value, '数量'));
}

export function parseRate(value: string): Rate {
  return Rate.percent(assertText(value, '费率'));
}

export function safeParseMoney(value: unknown): WireResult<Money> {
  const text = textResult(value, '金额');
  if (!text.ok) return text;
  return attempt(() => Money.from(text.value));
}

export function safeParseQuantity(value: unknown): WireResult<Quantity> {
  const text = textResult(value, '数量');
  if (!text.ok) return text;
  return attempt(() => Quantity.from(text.value));
}

export function safeParseRate(value: unknown): WireResult<Rate> {
  const text = textResult(value, '费率');
  if (!text.ok) return text;
  return attempt(() => Rate.percent(text.value));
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
