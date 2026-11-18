// 金额的最后出口
import type { Decimal } from 'decimal.js';
import { COST_SCALE, MAX_COST, MAX_MONEY, MONEY_SCALE, ROUNDING, type MoneyScale } from './constants.js';
import { dec, MoneyDecimal, type DecInput } from './decimal.js';
import { MoneyError } from './errors.js';

const MAX_BY_SCALE: Record<MoneyScale, string> = { 2: MAX_MONEY, 4: MAX_COST };

// 归一化零
function norm(value: Decimal): Decimal {
  return value.isZero() ? new MoneyDecimal(0) : value;
}

// 金额范围校验
export function guardMagnitude(value: Decimal, scale: MoneyScale): Decimal {
  const v = norm(value);
  // abs：取绝对值，负数变成正数，正数保持不变 | gt：大于
  if (v.abs().gt(new MoneyDecimal(MAX_BY_SCALE[scale]))) {
    throw new MoneyError('OUT_OF_RANGE', 'INPUT', '金额超出允许范围: ' + v.toFixed(), {
      scale,
    });
  }
  return v;
}

// 小数位校验
export function assertScaleWithin(value: Decimal, scale: MoneyScale): Decimal {
  const v = norm(value);
  // decimalPlaces：返回实际小数位数
  if (v.decimalPlaces() > scale) {
    throw new MoneyError(
      'SCALE_EXCEEDED',
      'INPUT',
      '小数位过多（最多 ' + scale + ' 位，实际 ' + v.decimalPlaces() + ' 位）: ' + v.toFixed(),
      { scale },
    );
  }
  return v;
}

// 舍入具体小数位数，然后校验金额范围
export function quantize(value: DecInput, scale: MoneyScale): Decimal {
  // toDecimalPlaces(scale, ROUNDING)：按 HALF_UP 舍入到 scale 位。
  const rounded = dec(value).toDecimalPlaces(scale, ROUNDING);
  return guardMagnitude(rounded, scale);
}

// 舍入到2位小数
export function round2(value: DecInput): Decimal {
  return quantize(value, MONEY_SCALE);
}

// 舍入到4位小数
export function round4(value: DecInput): Decimal {
  return quantize(value, COST_SCALE);
}

// 不校验小数位数，舍入到 2 位后 toFixed(2) 成文本
export function moneyText(value: DecInput): string {
  return quantize(value, MONEY_SCALE).toFixed(MONEY_SCALE);
}

// 不校验小数位数，舍入到 4 位后 toFixed(4) 成文本
export function costText(value: DecInput): string {
  return quantize(value, COST_SCALE).toFixed(COST_SCALE);
}

// 校验必须为2位小数位数，超了报错，不超toFixed(2) 成文本
export function moneyTextStrict(value: DecInput): string {
  const v = assertScaleWithin(dec(value), MONEY_SCALE);
  return guardMagnitude(v, MONEY_SCALE).toFixed(MONEY_SCALE);
}

// 校验必须为4位小数位数，超了报错，不超toFixed(4) 成文本
export function costTextStrict(value: DecInput): string {
  const v = assertScaleWithin(dec(value), COST_SCALE);
  return guardMagnitude(v, COST_SCALE).toFixed(COST_SCALE);
}
