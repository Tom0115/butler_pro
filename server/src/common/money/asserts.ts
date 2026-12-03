import { ERR } from '@butler/api-contracts';
import { exactMoney, exactQuantity, isNegDecimal, type DecInput } from '@butler/money-kernel';
import { BizException } from '../exceptions/biz.exception.js';

export function assertNonNegativeMoney(value: DecInput, label: string): string {
  const normalized = exactMoney(value);
  if (isNegDecimal(normalized)) {
    throw new BizException(ERR.VALIDATION.FAILED, `${label}不能为负`);
  }
  return normalized;
}

export function assertNonNegativeQuantity(value: DecInput, label: string): string {
  const normalized = exactQuantity(value);
  if (isNegDecimal(normalized)) {
    throw new BizException(ERR.VALIDATION.FAILED, `${label}不能为负`);
  }
  return normalized;
}
