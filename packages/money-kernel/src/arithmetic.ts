import type { Decimal } from 'decimal.js';
import { dec, MoneyDecimal, type DecInput } from './decimal.js';
import { MoneyError } from './errors.js';

// 包内纯十进制运算：只做入参归一与零归一，不做量级/位宽护栏
// 量级/位宽护栏由值对象（按 spec）与公式层（Money.round）负责

function normZero(value: Decimal): Decimal {
  return value.isZero() ? new MoneyDecimal(0) : value;
}

// 求和
export function add(...values: DecInput[]): Decimal {
  const total = values.reduce<Decimal>((acc, v) => acc.plus(dec(v)), new MoneyDecimal(0));
  return normZero(total);
}

// 减法
export function sub(a: DecInput, b: DecInput): Decimal {
  return normZero(dec(a).minus(dec(b)));
}

// 取反：负数变正数，正数变负数
export function neg(value: DecInput): Decimal {
  return normZero(dec(value).negated());
}

// 取绝对值：负数变正数，正数不变
export function abs(value: DecInput): Decimal {
  return normZero(dec(value).abs());
}

// 乘法
export function mul(a: DecInput, b: DecInput): Decimal {
  return dec(a).times(dec(b));
}

// 除法
export function div(a: DecInput, b: DecInput): Decimal {
  const divisor = dec(b);
  if (divisor.isZero()) throw new MoneyError('DIVISION_BY_ZERO', '除数为 0', { divisor: '0' });
  return dec(a).div(divisor);
}

// 比较
export function cmp(a: DecInput, b: DecInput): number {
  return dec(a).comparedTo(dec(b));
}

// 是否为0
export function isZero(value: DecInput): boolean {
  return dec(value).isZero();
}
