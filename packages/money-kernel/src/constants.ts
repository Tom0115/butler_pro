import { Decimal } from 'decimal.js';

export const DECIMAL_PRECISION = 50;
export const ROUNDING = Decimal.ROUND_HALF_UP;

// 金额值类型 = 一个 DB 数值类型 (precision, scale)；上限由这两者推导，不再手写
export interface DecimalSpec {
  precision: number;
  scale: number;
}

export const MONEY_SPEC: DecimalSpec = { precision: 12, scale: 2 };
export const QUANTITY_SPEC: DecimalSpec = { precision: 12, scale: 2 };
export const UNIT_PRICE_SPEC: DecimalSpec = { precision: 12, scale: 2 };
export const COST_SPEC: DecimalSpec = { precision: 12, scale: 4 };
export const RATE_SPEC: DecimalSpec = { precision: 5, scale: 2 };

// 费率通用值域（百分比语义）
export const MIN_RATE = '0';
export const MAX_RATE = '100';
// 折扣率下限（免费/负折扣不合法）
export const MIN_DISCOUNT_RATE = '0.01';
