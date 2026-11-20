import { MAX_RATE, MIN_DISCOUNT_RATIO, MONEY_SPEC } from '@butler/money-kernel';
import { dec } from '@butler/money-kernel/decimal';

function maxTextOfSpec(precision: number, scale: number): string {
  return '9'.repeat(precision - scale) + (scale > 0 ? '.' + '9'.repeat(scale) : '');
}

export const MAX_MONEY_TEXT = maxTextOfSpec(MONEY_SPEC.precision, MONEY_SPEC.scale);
export const MIN_DISCOUNT_PERCENT = dec(MIN_DISCOUNT_RATIO).times(100).toNumber();
export const MAX_DISCOUNT_PERCENT = Number(MAX_RATE);
