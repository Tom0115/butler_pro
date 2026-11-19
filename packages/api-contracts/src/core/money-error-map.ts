import { isMoneyError, type MoneyErrorCategory, type MoneyErrorCode } from '@butler/money-contract';
import { ERR } from './errors.js';

export type MoneyWireCode =
  | typeof ERR.MONEY.INVALID
  | typeof ERR.MONEY.OUT_OF_RANGE
  | typeof ERR.SYSTEM.ERROR;

interface MoneyWireEntry {
  code: MoneyWireCode;
  status: 400 | 500;
}

const MONEY_ERROR_TO_WIRE: Record<MoneyErrorCode, MoneyWireEntry> = Object.freeze({
  INVALID_DECIMAL: { code: ERR.MONEY.INVALID, status: 400 },
  INVALID_WEIGHT: { code: ERR.MONEY.INVALID, status: 400 },
  OUT_OF_RANGE: { code: ERR.MONEY.OUT_OF_RANGE, status: 400 },
  SCALE_EXCEEDED: { code: ERR.MONEY.INVALID, status: 400 },
  DIVISION_BY_ZERO: { code: ERR.SYSTEM.ERROR, status: 500 },
  RATE_OUT_OF_RANGE: { code: ERR.MONEY.INVALID, status: 400 },
  NEGATIVE_NOT_ALLOWED: { code: ERR.MONEY.INVALID, status: 400 },
  INVARIANT_VIOLATION: { code: ERR.SYSTEM.ERROR, status: 500 },
});

export interface MoneyErrorMapping {
  code: MoneyWireCode;
  status: number;
  category: MoneyErrorCategory;
  message: string;
  context?: Record<string, unknown>;
}

export function mapMoneyError(error: unknown): MoneyErrorMapping | null {
  if (!isMoneyError(error)) return null;
  const entry = MONEY_ERROR_TO_WIRE[error.code] ?? { code: ERR.SYSTEM.ERROR, status: 500 };
  const out: MoneyErrorMapping = {
    code: entry.code,
    status: entry.status,
    category: error.category,
    message: error.message,
  };
  if (error.context) out.context = error.context;
  return out;
}
