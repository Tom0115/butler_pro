import { Money, Quantity, Rate, type DecInput } from '@butler/money-kernel';
import { isMoneyError, toWireViolation, type WireResult } from './wire-errors.js';

export function parseMoney(value: DecInput): Money {
  return Money.from(value);
}

export function parseQuantity(value: DecInput): Quantity {
  return Quantity.from(value);
}

export function parseRate(percent: number | string): Rate {
  return Rate.percent(String(percent));
}

export function safeParseMoney(value: DecInput): WireResult<Money> {
  return attempt(() => Money.from(value));
}

export function safeParseQuantity(value: DecInput): WireResult<Quantity> {
  return attempt(() => Quantity.from(value));
}

export function safeParseRate(percent: number | string): WireResult<Rate> {
  return attempt(() => Rate.percent(String(percent)));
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
