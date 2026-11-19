import { Decimal } from 'decimal.js';
import { MoneyError } from './errors.js';

// 严格校验入参必须是规范十进制字符串
const DECIMAL_TEXT = /^-?\d+(\.\d+)?$/;

// 引擎配置：精度与舍入模式（唯一来源）
export const DECIMAL_PRECISION = 50;
export const ROUNDING = Decimal.ROUND_HALF_UP;

export const MoneyDecimal = Decimal.clone({ precision: DECIMAL_PRECISION, rounding: ROUNDING });

export type DecInput = string | Decimal;

// 判断 value 是否为 Decimal 实例（包括子类）
export function isDecimalInstance(value: unknown): value is Decimal {
  return Decimal.isDecimal(value);
}

// 判断一个字符串是否是合法的规范十进制文本
export function isDecimalText(value: string): boolean {
  return typeof value === 'string' && DECIMAL_TEXT.test(value);
}

// 把任意值转成人类可读的字符串，专门用于错误信息
export function describe(value: unknown): string {
  if (Decimal.isDecimal(value)) {
    const d = value as Decimal;
    try {
      return 'Decimal(' + d.toString() + ')';
    } catch {
      return 'Decimal(<unprintable>)';
    }
  }
  if (value === null) return 'null';
  if (value === undefined) return 'undefined';
  return typeof value === 'object' ? Object.prototype.toString.call(value) : String(value);
}

// 金额统一入口函数，判断是否为decimal和字类、判断是否为规范十进制字符串、统一为 MoneyDecimal
export function dec(value: DecInput): Decimal {
  if (Decimal.isDecimal(value)) {
    const d = value as Decimal;
    if ((d.constructor as unknown) === MoneyDecimal) return d;
    return new MoneyDecimal(d.toString());
  }
  if (typeof value === 'string') {
    if (!DECIMAL_TEXT.test(value)) {
      throw new MoneyError('INVALID_AMOUNT', 'INPUT', '非法金额: ' + value);
    }
    return new MoneyDecimal(value);
  }
  throw new MoneyError('INVALID_AMOUNT', 'INPUT', '非法金额入参（禁止 number）: ' + describe(value));
}
