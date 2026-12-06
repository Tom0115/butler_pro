import { isMoneyError, type MoneyErrorCode } from '@butler/money-kernel';
import { ERR } from './errors.js';

type MoneyWireCode =
  | typeof ERR.MONEY.INVALID
  | typeof ERR.MONEY.OUT_OF_RANGE
  | typeof ERR.VALIDATION.FAILED
  | typeof ERR.SYSTEM.ERROR;

const MONEY_ERROR_TO_WIRE: Record<MoneyErrorCode, MoneyWireCode> = Object.freeze({
  INVALID_DECIMAL: ERR.MONEY.INVALID,
  INVALID_WEIGHT: ERR.MONEY.INVALID,
  OUT_OF_RANGE: ERR.MONEY.OUT_OF_RANGE,
  SCALE_EXCEEDED: ERR.MONEY.INVALID,
  RATE_OUT_OF_RANGE: ERR.MONEY.INVALID,
  NEGATIVE_NOT_ALLOWED: ERR.MONEY.INVALID,
  RULE_VIOLATION: ERR.VALIDATION.FAILED,
  INVARIANT_VIOLATION: ERR.SYSTEM.ERROR,
});

const INTERNAL_MESSAGE = '系统错误，请稍后重试';

interface MoneyErrorMapping {
  code: MoneyWireCode;
  message: string;
  context?: Record<string, unknown>;
}

export function mapMoneyError(error: unknown): MoneyErrorMapping | null {
  if (!isMoneyError(error)) return null;
  const wire = MONEY_ERROR_TO_WIRE[error.code] ?? ERR.SYSTEM.ERROR;
  const out: MoneyErrorMapping = {
    code: wire,
    message: wire === ERR.SYSTEM.ERROR ? INTERNAL_MESSAGE : error.message,
  };
  if (error.context) out.context = error.context;
  return out;
}
