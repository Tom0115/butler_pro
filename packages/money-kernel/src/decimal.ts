import { Decimal } from 'decimal.js';
import { MoneyError } from './errors.js';

// 引擎配置：精度与舍入模式（唯一来源）
export const DECIMAL_PRECISION = 50;
export const ROUNDING: Decimal.Rounding = Decimal.ROUND_HALF_UP;

export const MoneyDecimal = Decimal.clone({ precision: DECIMAL_PRECISION, rounding: ROUNDING });

// 零归一：负零与零统一为正零，杜绝 "-0" 落库/外显
export function normZero(value: Decimal): Decimal {
  return value.isZero() ? new MoneyDecimal(0) : value;
}

// 入参文本上限，防御超长字符串构造
const MAX_DECIMAL_TEXT_LENGTH = 100;
const DECIMAL_TEXT = /^-?\d+(\.\d+)?$/;

export type DecInput = string | Decimal;

// 判断一个字符串是否是合法的规范十进制文本
// 判断字符串是否为合法十进制文本（可选负号 + 整数 + 可选小数，禁科学计数）
export function isDecimalText(value: string): boolean {
  return DECIMAL_TEXT.test(value);
}

// 把任意值转成人类可读的字符串，专门用于错误信息
// 把任意值转成人类可读字符串，专用于错误信息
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

// 判断异常是否 decimal.js 的解析错误（区分可转译的输入错误与内部错误）
function isDecimalParseError(error: unknown): boolean {
  return error instanceof Error && error.message.includes('DecimalError');
}

// 金额统一入口函数：Decimal 归一，拒绝非有限数/number，string 校验形态与长度
export function dec(value: DecInput): Decimal {
  let result: Decimal;
  if (Decimal.isDecimal(value)) {
    const d = value as Decimal;
    if ((d.constructor as unknown) === MoneyDecimal) {
      result = d;
    } else {
      try {
        result = new MoneyDecimal(d.toString());
      } catch (error) {
        if (isDecimalParseError(error)) {
          throw new MoneyError('INVALID_DECIMAL', '非法数值: ' + describe(value), { input: describe(value) });
        }
        throw error;
      }
    }
  } else if (typeof value === 'string') {
    if (value.length > MAX_DECIMAL_TEXT_LENGTH || !isDecimalText(value)) {
      throw new MoneyError('INVALID_DECIMAL', '非法数值: ' + value, { value });
    }
    try {
      result = new MoneyDecimal(value);
    } catch (error) {
      if (isDecimalParseError(error)) {
        throw new MoneyError('INVALID_DECIMAL', '非法数值: ' + value, { value });
      }
      throw error;
    }
  } else {
    throw new MoneyError('INVALID_DECIMAL', '非法数值入参（禁止 number）: ' + describe(value), { input: describe(value) });
  }
  if (!result.isFinite()) {
    throw new MoneyError('INVALID_DECIMAL', '非法数值（必须为有限数）: ' + describe(value), { input: describe(value) });
  }
  return result;
}
