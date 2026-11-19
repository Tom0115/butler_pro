import { isMoneyError, type MoneyErrorCategory, type MoneyErrorCode } from '@butler/money-contract';
import { ERR } from './errors.js';

export type MoneyWireCode =
  | typeof ERR.MONEY.INVALID
  | typeof ERR.MONEY.OUT_OF_RANGE
  | typeof ERR.SYSTEM.ERROR;

const MONEY_ERROR_TO_WIRE: Record<MoneyErrorCode, MoneyWireCode> = Object.freeze({
  INVALID_DECIMAL: ERR.MONEY.INVALID,
  INVALID_WEIGHT: ERR.MONEY.INVALID,
  OUT_OF_RANGE: ERR.MONEY.OUT_OF_RANGE,
  SCALE_EXCEEDED: ERR.MONEY.INVALID,
  DIVISION_BY_ZERO: ERR.SYSTEM.ERROR,
  RATE_OUT_OF_RANGE: ERR.MONEY.INVALID,
  NEGATIVE_NOT_ALLOWED: ERR.MONEY.INVALID,
  INVARIANT_VIOLATION: ERR.SYSTEM.ERROR,
});

const INTERNAL_MESSAGE = '系统错误，请稍后重试';

export interface MoneyErrorMapping {
  code: MoneyWireCode;
  category: MoneyErrorCategory;
  message: string;
  diagnostic: string;
  context?: Record<string, unknown>;
}

export function mapMoneyError(error: unknown): MoneyErrorMapping | null {
  if (!isMoneyError(error)) return null;
  const wire = MONEY_ERROR_TO_WIRE[error.code];
  if (!wire) {
    const fallback: MoneyErrorMapping = {
      code: ERR.SYSTEM.ERROR,
      category: 'INTERNAL',
      message: INTERNAL_MESSAGE,
      diagnostic: error.message ?? '未知金额错误',
    };
    if (error.context) fallback.context = error.context;
    return fallback;
  }
  const category = error.category ?? 'INTERNAL';
  const out: MoneyErrorMapping = {
    code: wire,
    category,
    message: category === 'INTERNAL' ? INTERNAL_MESSAGE : error.message,
    diagnostic: error.message,
  };
  if (error.context) out.context = error.context;
  return out;
}
