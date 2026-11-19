import { Decimal } from 'decimal.js';
import { MoneyError } from './errors.js';

// 引擎配置：精度与舍入模式（唯一来源）
export const DECIMAL_PRECISION = 50;
export const ROUNDING: Decimal.Rounding = Decimal.ROUND_HALF_UP;

export const MoneyDecimal = Decimal.clone({ precision: DECIMAL_PRECISION, rounding: ROUNDING });

// 入参文本上限，防御超长字符串构造
const MAX_DECIMAL_TEXT_LENGTH = 100;
const DECIMAL_TEXT = /^-?\d+(\.\d+)?$/;

export type DecInput = string | Decimal;

// 判断一个字符串是否是合法的规范十进制文本
export function isDecimalText(value: string): boolean {
  return DECIMAL_TEXT.test(value);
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

// 金额统一入口函数：Decimal 归一，string 校验形态与长度；禁止 number
export function dec(value: DecInput): Decimal {
  if (Decimal.isDecimal(value)) {
    const d = value as Decimal;
    if ((d.constructor as unknown) === MoneyDecimal) return d;
    return new MoneyDecimal(d.toString());
  }
  if (typeof value === 'string') {
    if (value.length > MAX_DECIMAL_TEXT_LENGTH || !isDecimalText(value)) {
      throw new MoneyError('INVALID_DECIMAL', '非法数值: ' + value, { value });
    }
    return new MoneyDecimal(value);
  }
  throw new MoneyError('INVALID_DECIMAL', '非法数值入参（禁止 number）: ' + describe(value), { input: describe(value) });
}
