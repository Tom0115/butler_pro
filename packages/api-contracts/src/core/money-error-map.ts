import { isMoneyError, type MoneyErrorCode } from '@butler/money-kernel';
import { ERR } from './errors.js';

type MoneyWireCode =
  | typeof ERR.MONEY[keyof typeof ERR.MONEY]
  | typeof ERR.VALIDATION.FAILED
  | typeof ERR.SYSTEM.ERROR;

type MoneyErrorExit =
  | { internal: false; code: Exclude<MoneyWireCode, typeof ERR.SYSTEM.ERROR> }
  | { internal: true; code: typeof ERR.SYSTEM.ERROR };

const INTERNAL_EXIT: MoneyErrorExit = Object.freeze({
  internal: true,
  code: ERR.SYSTEM.ERROR,
});

const MONEY_ERROR_EXITS: Record<MoneyErrorCode, MoneyErrorExit> = Object.freeze({
  INVALID_DECIMAL: { internal: false, code: ERR.MONEY.INVALID },
  INVALID_WEIGHT: { internal: false, code: ERR.MONEY.INVALID },
  OUT_OF_RANGE: { internal: false, code: ERR.MONEY.OUT_OF_RANGE },
  SCALE_EXCEEDED: { internal: false, code: ERR.MONEY.INVALID },
  RATE_OUT_OF_RANGE: { internal: false, code: ERR.MONEY.INVALID },
  NEGATIVE_NOT_ALLOWED: { internal: false, code: ERR.MONEY.INVALID },
  RULE_VIOLATION: { internal: false, code: ERR.VALIDATION.FAILED },
  INVARIANT_VIOLATION: INTERNAL_EXIT,
});

const INTERNAL_MESSAGE = '系统错误，请稍后重试';

interface MoneyErrorMapping {
  code: MoneyWireCode;
  message: string;
  context?: Record<string, unknown>;
}

export function mapMoneyError(error: unknown): MoneyErrorMapping | null {
  if (!isMoneyError(error)) return null;
  const exit = MONEY_ERROR_EXITS[error.code] ?? INTERNAL_EXIT;
  const out: MoneyErrorMapping = {
    code: exit.code,
    message: exit.internal ? INTERNAL_MESSAGE : error.message,
  };
  if (!exit.internal && error.context) out.context = error.context;
  return out;
}
