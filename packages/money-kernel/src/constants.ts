export interface DecimalSpec {
  readonly precision: number;
  readonly scale: number;
}

// 统一校验并冻结：precision、scale 必须为整数，且 precision > scale >= 0
export function defineSpec(precision: number, scale: number): DecimalSpec {
  if (!Number.isInteger(precision) || !Number.isInteger(scale)) {
    throw new Error('DecimalSpec 的 precision/scale 必须是整数: ' + precision + '/' + scale);
  }
  if (scale < 0 || precision <= scale) {
    throw new Error('DecimalSpec 需满足 precision > scale >= 0: ' + precision + '/' + scale);
  }
  return Object.freeze({ precision, scale });
}

// 金额值类型 = DB 数值类型 (precision, scale)；上限由 precision/scale 推导（见 numeric.maxOf）
export const MONEY_SPEC = defineSpec(12, 2);
export const QUANTITY_SPEC = defineSpec(12, 2);
export const COST_SPEC = defineSpec(12, 4);
export const RATE_SPEC = defineSpec(5, 2);

// 费率通用值域（百分比语义）
export const MIN_RATE = '0';
export const MAX_RATE = '100';
// 折扣率下限（比率口径：0.0001 = 0.01%，免费/负折扣不合法）
export const MIN_DISCOUNT_RATIO = '0.0001';
