import { MONEY_ERROR_META, isMoneyError, type MoneyError, type MoneyErrorCategory, type MoneyErrorCode } from '@butler/money-kernel';

export { isMoneyError };

// code 为内核码（最终 ERR.MONEY.* 映射在 api-contracts/server，P4）
export interface WireViolation {
  code: MoneyErrorCode;
  category: MoneyErrorCategory;
  message: string;
  diagnostic: string;
  context?: Record<string, unknown>;
}

export type WireResult<T> = { ok: true; value: T } | { ok: false; error: WireViolation };

const DEFAULT_MESSAGES: Record<MoneyErrorCode, string> = {
  INVALID_DECIMAL: '金额格式非法',
  INVALID_WEIGHT: '分摊参数非法',
  OUT_OF_RANGE: '金额超出允许范围',
  SCALE_EXCEEDED: '金额小数位过多',
  DIVISION_BY_ZERO: '计算除数为零',
  RATE_OUT_OF_RANGE: '费率超出允许范围',
  NEGATIVE_NOT_ALLOWED: '金额不能为负',
  INVARIANT_VIOLATION: '金额计算内部错误',
};

export function toWireViolation(error: MoneyError): WireViolation {
  const category = error.category ?? MONEY_ERROR_META[error.code]?.category ?? 'INTERNAL';
  const out: WireViolation = {
    code: error.code,
    category,
    message: DEFAULT_MESSAGES[error.code] ?? '金额计算错误',
    diagnostic: error.message,
  };
  if (error.context) out.context = error.context;
  return out;
}
