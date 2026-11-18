import { Decimal } from 'decimal.js';

export const DECIMAL_PRECISION = 50;
export const ROUNDING = Decimal.ROUND_HALF_UP;

export const MONEY_SCALE = 2;
export const QUANTITY_SCALE = 2;
export const UNIT_PRICE_SCALE = 2;
export const RATE_SCALE = 2;
export const COST_SCALE = 4;

export type MoneyScale = 2 | 4;

export const MAX_MONEY = '9999999999.99';
export const MAX_QUANTITY = '9999999999.99';
export const MAX_COST = '99999999.9999';

export const MIN_RATE = '0';
export const MAX_RATE = '100';

export const CURRENCY_CNY = 'CNY';
