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

export function violationOf(
  code: MoneyErrorCode,
  diagnostic: string,
  context?: Record<string, unknown>,
): WireViolation {
  const out: WireViolation = {
    code,
    category: MONEY_ERROR_META[code]?.category ?? 'INTERNAL',
    message: DEFAULT_MESSAGES[code] ?? '金额计算错误',
    diagnostic,
  };
  if (context) out.context = context;
  return out;
}

export function toWireViolation(error: MoneyError): WireViolation {
  const out = violationOf(error.code, error.message, error.context);
  out.category = error.category ?? out.category;
  return out;
}
