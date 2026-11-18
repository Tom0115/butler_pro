export type MoneyErrorCategory = 'INPUT' | 'DOMAIN' | 'INTERNAL';

export type MoneyErrorCode =
  | 'INVALID_AMOUNT'
  | 'OUT_OF_RANGE'
  | 'SCALE_EXCEEDED'
  | 'DIVISION_BY_ZERO'
  | 'CURRENCY_MISMATCH'
  | 'INVALID_RATE'
  | 'RATE_OUT_OF_RANGE'
  | 'NEGATIVE_NOT_ALLOWED'
  | 'INVALID_QUANTITY'
  | 'INVARIANT_VIOLATION';

export class MoneyError extends Error {
  readonly code: MoneyErrorCode;
  readonly category: MoneyErrorCategory;
  readonly context: Record<string, unknown> | undefined;

  constructor(
    code: MoneyErrorCode,
    category: MoneyErrorCategory,
    message: string,
    context?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'MoneyError';
    this.code = code;
    this.category = category;
    this.context = context;
  }
}
