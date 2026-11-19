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

export interface MoneyErrorMapping {
  code: MoneyWireCode;
  category: MoneyErrorCategory;
  message: string;
  context?: Record<string, unknown>;
}

export function mapMoneyError(error: unknown): MoneyErrorMapping | null {
  if (!isMoneyError(error)) return null;
  const code = MONEY_ERROR_TO_WIRE[error.code] ?? ERR.SYSTEM.ERROR;
  const out: MoneyErrorMapping = { code, category: error.category, message: error.message };
  if (error.context) out.context = error.context;
  return out;
}
