import { ERR } from '@butler/api-contracts';
import { moneyRounded } from '../../../common/money/index.js';
import type { DecInput } from '@butler/money-kernel';
import { BizException } from '../../../common/exceptions/biz.exception.js';

export function applyOrderDiscount(grossInput: DecInput, discountInput: DecInput): {
  gross: string;
  discount: string;
  net: string;
} {
  const gross = moneyRounded(grossInput);
  if (gross.isNegative()) {
    throw new BizException(ERR.VALIDATION.FAILED, '折前金额不能为负');
  }
  let discount = moneyRounded(discountInput);
  if (discount.isNegative()) discount = moneyRounded('0');
  if (discount.compare(gross) > 0) discount = gross;
  return {
    gross: gross.toWire(),
    discount: discount.toWire(),
    net: gross.minus(discount).toWire(),
  };
}
