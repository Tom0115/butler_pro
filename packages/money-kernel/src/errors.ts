export type MoneyErrorCategory = 'INPUT' | 'DOMAIN' | 'INTERNAL';

export type MoneyErrorCode =
  | 'INVALID_DECIMAL'
  | 'INVALID_WEIGHT'
  | 'OUT_OF_RANGE'
  | 'SCALE_EXCEEDED'
  | 'DIVISION_BY_ZERO'
  | 'RATE_OUT_OF_RANGE'
  | 'NEGATIVE_NOT_ALLOWED'
  | 'INVARIANT_VIOLATION';

// code -> category 唯一事实源
export const MONEY_ERROR_META = Object.freeze({
  INVALID_DECIMAL: { category: 'INPUT' },
  INVALID_WEIGHT: { category: 'INPUT' },
  OUT_OF_RANGE: { category: 'INPUT' },
  SCALE_EXCEEDED: { category: 'INPUT' },
  DIVISION_BY_ZERO: { category: 'DOMAIN' },
  RATE_OUT_OF_RANGE: { category: 'INPUT' },
  NEGATIVE_NOT_ALLOWED: { category: 'DOMAIN' },
  INVARIANT_VIOLATION: { category: 'INTERNAL' },
} as const);

export class MoneyError extends Error {
  readonly code: MoneyErrorCode;
  readonly category: MoneyErrorCategory;
  readonly context: Record<string, unknown> | undefined;

  constructor(code: MoneyErrorCode, message: string, context?: Record<string, unknown>) {
    super(message);
    this.name = 'MoneyError';
    this.code = code;
    this.category = MONEY_ERROR_META[code].category;
    this.context = context;
  }

  toJSON(): {
    name: string;
    code: MoneyErrorCode;
    category: MoneyErrorCategory;
    message: string;
    context?: Record<string, unknown>;
  } {
    const out: {
      name: string;
      code: MoneyErrorCode;
      category: MoneyErrorCategory;
      message: string;
      context?: Record<string, unknown>;
    } = { name: this.name, code: this.code, category: this.category, message: this.message };
    if (this.context) out.context = this.context;
    return out;
  }
}
