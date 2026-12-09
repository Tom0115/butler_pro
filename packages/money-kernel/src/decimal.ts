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

// 判断字符串是否为合法十进制文本（可选负号 + 整数 + 可选小数，禁科学计数）
export function isDecimalText(value: string): boolean {
  return DECIMAL_TEXT.test(value);
}

// 把任意值转成人类可读的字符串，专门用于错误信息
export function describe(value: unknown): string {
  if (Decimal.isDecimal(value)) return 'Decimal(' + (value as Decimal).toString() + ')';
  if (value === null) return 'null';
  if (value === undefined) return 'undefined';
  return typeof value === 'object' ? Object.prototype.toString.call(value) : String(value);
}

// 非法入参的统一出口：文案与 context.input 恒存同一 describe 字形（三处错误同构，单点构造）
function invalidInput(value: unknown, reason: string): MoneyError {
  const shown = describe(value);
  return new MoneyError('INVALID_DECIMAL', reason + shown, { input: shown });
}

// 金额统一入口函数：Decimal 实例按 constructor 归一（外部低精度实例经 toString 重建，防精度污染），string 先过形态与长度校验再构造（regex 文法 ⊂ decimal.js 文法，构造必成），number 一律拒收
export function dec(value: DecInput): Decimal {
  let result: Decimal;
  if (Decimal.isDecimal(value)) {
    const d = value as Decimal;
    result = (d.constructor as unknown) === MoneyDecimal ? d : new MoneyDecimal(d.toString());
  } else if (typeof value === 'string') {
    if (value.length > MAX_DECIMAL_TEXT_LENGTH || !isDecimalText(value)) {
      throw invalidInput(value, '非法数值: ');
    }
    result = new MoneyDecimal(value);
  } else {
    throw invalidInput(value, typeof value === 'number' ? '非法数值入参（禁止 number）: ' : '非法数值入参: ');
  }
  if (!result.isFinite()) {
    throw invalidInput(value, '非法数值（必须为有限数）: ');
  }
  return result;
}
