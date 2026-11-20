import type { Decimal } from 'decimal.js';
import { MONEY_SPEC, type DecimalSpec } from './constants.js';
import { dec, MoneyDecimal, normZero, ROUNDING, type DecInput } from './decimal.js';
import { MoneyError } from './errors.js';

const MAX_CACHE = new Map<string, Decimal>();

// 位宽上限：由 (precision, scale) 推导，按 spec 缓存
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

// 量级校验：按 spec 推导的上限
export function guardMagnitude(value: Decimal, spec: DecimalSpec): Decimal {
  const v = normZero(value);
  if (v.abs().gt(maxOf(spec))) {
    throw new MoneyError('OUT_OF_RANGE', '数值超出允许范围: ' + v.toFixed(), {
      precision: spec.precision,
      scale: spec.scale,
    });
  }
  return v;
}

// 小数位校验：按 spec.scale
export function assertScaleWithin(value: Decimal, spec: DecimalSpec): Decimal {
  const v = normZero(value);
  if (v.decimalPlaces() > spec.scale) {
    throw new MoneyError(
      'SCALE_EXCEEDED',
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

// 组合校验：位宽 + 量级一次过
export function assertFits(value: Decimal, spec: DecimalSpec): Decimal {
  return guardMagnitude(assertScaleWithin(value, spec), spec);
}

export function round2(value: DecInput): Decimal {
  return quantize(value, MONEY_SPEC);
}
