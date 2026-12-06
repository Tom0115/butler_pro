export type MoneyErrorCode =
  | 'INVALID_DECIMAL'
  | 'INVALID_WEIGHT'
  | 'OUT_OF_RANGE'
  | 'SCALE_EXCEEDED'
  | 'RATE_OUT_OF_RANGE'
  | 'NEGATIVE_NOT_ALLOWED'
  | 'RULE_VIOLATION'
  | 'INVARIANT_VIOLATION';

const MONEY_ERROR_BRAND = Symbol.for('@butler/money-kernel/MoneyError');

// 金额域错误：fail-fast 抛出，携带稳定 code 与可选 context，由 mapMoneyError 统一转 wire 错误
export class MoneyError extends Error {
  readonly code: MoneyErrorCode;
  readonly context: Record<string, unknown> | undefined;

  constructor(code: MoneyErrorCode, message: string, context?: Record<string, unknown>) {
    super(message);
    this.name = 'MoneyError';
    this.code = code;
    this.context = context;
    Object.defineProperty(this, MONEY_ERROR_BRAND, { value: true });
  }
}

// 类型守卫：按全局品牌标记识别，跨 ESM/CJS 两份构建产物与跨打包副本都成立（instanceof 做不到）
export function isMoneyError(value: unknown): value is MoneyError {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as Record<symbol, unknown>)[MONEY_ERROR_BRAND] === true
  );
}
