import type { DecimalSpec } from './constants.js';
import { dec, type DecInput } from './decimal.js';
import { assertFits, quantize } from './rounding.js';

// canonical 文本唯一出口：默认量化到 spec.scale；strict 模式拒绝超位宽/超量级
export function textOf(value: DecInput, spec: DecimalSpec, strict = false): string {
  if (strict) {
    return assertFits(dec(value), spec).toFixed(spec.scale);
  }
  return quantize(value, spec).toFixed(spec.scale);
}
