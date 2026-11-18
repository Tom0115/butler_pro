import type { Decimal } from 'decimal.js';
import { COST_SPEC, MONEY_SPEC, ROUNDING, type DecimalSpec } from './constants.js';
import { dec, MoneyDecimal, type DecInput } from './decimal.js';
import { MoneyError } from './errors.js';

const MAX_CACHE = new Map<string, Decimal>();

// 由 (precision, scale) 推导上限，按 spec 缓存
export function maxOf(spec: DecimalSpec): Decimal {
  const key = spec.precision + ':' + spec.scale;
  const cached = MAX_CACHE.get(key);
  if (cached) return cached;
  const intDigits = spec.precision - spec.scale;
  const text = '9'.repeat(intDigits) + '.' + '9'.repeat(spec.scale);
  const max = new MoneyDecimal(text);
  MAX_CACHE.set(key, max);
  return max;
}

// 归一化零
function norm(value: Decimal): Decimal {
  return value.isZero() ? new MoneyDecimal(0) : value;
}

// 量级校验：按 spec 推导的上限
export function guardMagnitude(value: Decimal, spec: DecimalSpec): Decimal {
  const v = norm(value);
  if (v.abs().gt(maxOf(spec))) {
    throw new MoneyError('OUT_OF_RANGE', 'INPUT', '金额超出允许范围: ' + v.toFixed(), {
      precision: spec.precision,
      scale: spec.scale,
    });
  }
  return v;
}

// 小数位校验：按 spec.scale
export function assertScaleWithin(value: Decimal, spec: DecimalSpec): Decimal {
  const v = norm(value);
  if (v.decimalPlaces() > spec.scale) {
    throw new MoneyError(
      'SCALE_EXCEEDED',
      'INPUT',
      '小数位过多（最多 ' + spec.scale + ' 位，实际 ' + v.decimalPlaces() + ' 位）: ' + v.toFixed(),
      { scale: spec.scale },
    );
  }
  return v;
}

// 量化：取整到 spec.scale 并校验量级
export function quantize(value: DecInput, spec: DecimalSpec): Decimal {
  const rounded = dec(value).toDecimalPlaces(spec.scale, ROUNDING);
  return guardMagnitude(rounded, spec);
}

// 舍入到金额两位
export function round2(value: DecInput): Decimal {
  return quantize(value, MONEY_SPEC);
}

// 舍入到成本四位
export function round4(value: DecInput): Decimal {
  return quantize(value, COST_SPEC);
}

// 金额 canonical 文本
export function moneyText(value: DecInput): string {
  return quantize(value, MONEY_SPEC).toFixed(MONEY_SPEC.scale);
}

// 成本 canonical 文本
export function costText(value: DecInput): string {
  return quantize(value, COST_SPEC).toFixed(COST_SPEC.scale);
}

// 金额落库/外显严格出口：超位宽报错
export function moneyTextStrict(value: DecInput): string {
  const v = assertScaleWithin(dec(value), MONEY_SPEC);
  return guardMagnitude(v, MONEY_SPEC).toFixed(MONEY_SPEC.scale);
}

// 成本落库/外显严格出口
export function costTextStrict(value: DecInput): string {
  const v = assertScaleWithin(dec(value), COST_SPEC);
  return guardMagnitude(v, COST_SPEC).toFixed(COST_SPEC.scale);
}
