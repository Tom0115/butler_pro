export type MoneyErrorCode =
  | 'INVALID_DECIMAL'
  | 'INVALID_WEIGHT'
  | 'OUT_OF_RANGE'
  | 'SCALE_EXCEEDED'
  | 'DIVISION_BY_ZERO'
  | 'RATE_OUT_OF_RANGE'
  | 'NEGATIVE_NOT_ALLOWED'
  | 'INVARIANT_VIOLATION';

// 金额域错误：fail-fast 抛出，携带稳定 code 与可选 context，由 mapMoneyError 统一转 wire 错误
export class MoneyError extends Error {
  readonly code: MoneyErrorCode;
  readonly context: Record<string, unknown> | undefined;

  constructor(code: MoneyErrorCode, message: string, context?: Record<string, unknown>) {
    super(message);
    this.name = 'MoneyError';
    this.code = code;
    this.context = context;
  }
}

// 类型守卫：判断未知值是否 MoneyError 实例
export function isMoneyError(value: unknown): value is MoneyError {
  return value instanceof MoneyError;
}
