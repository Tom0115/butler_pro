import type { Decimal } from 'decimal.js';
import { MoneyError } from '../errors.js';

const VALUES = new WeakMap<object, Decimal>();

// 包内专用：登记金额对象的内部 Decimal（不对外导出，外部无法直取裸值）
export function setRaw(amount: object, value: Decimal): void {
  VALUES.set(amount, value);
}

export function rawOf(amount: object): Decimal {
  const value = VALUES.get(amount);
  if (!value) {
    throw new MoneyError('INVARIANT_VIOLATION', 'INTERNAL', '金额对象缺少内部值');
  }
  return value;
}
