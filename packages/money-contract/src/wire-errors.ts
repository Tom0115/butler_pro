import { MONEY_ERROR_META, MoneyError, type MoneyErrorCategory, type MoneyErrorCode } from '@butler/money-kernel';

export interface WireViolation {
  code: MoneyErrorCode;
  category: MoneyErrorCategory;
  message: string;
  context?: Record<string, unknown>;
}

export type WireResult<T> = { ok: true; value: T } | { ok: false; error: WireViolation };

export function isMoneyError(value: unknown): value is MoneyError {
  return value instanceof MoneyError;
}

export function toWireViolation(error: MoneyError): WireViolation {
  const out: WireViolation = {
    code: error.code,
    category: MONEY_ERROR_META[error.code].category,
    message: error.message,
  };
  if (error.context) out.context = error.context;
  return out;
}
