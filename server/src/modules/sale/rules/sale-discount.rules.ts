import { ERR } from '@butler/api-contracts';
import { cmpMoney, isNegMoney, roundMoney, subMoney, type DecInput } from '@butler/money-kernel';
import { BizException } from '../../../common/exceptions/biz.exception.js';

export function applyOrderDiscount(grossInput: DecInput, discountInput: DecInput): {
  gross: string;
  discount: string;
  net: string;
} {
  const gross = roundMoney(grossInput);
  if (isNegMoney(gross)) {
    throw new BizException(ERR.VALIDATION.FAILED, '折前金额不能为负');
  }
  let discount = roundMoney(discountInput);
  if (isNegMoney(discount)) discount = roundMoney('0');
  if (cmpMoney(discount, gross) > 0) discount = gross;
  return {
    gross,
    discount,
    net: subMoney(gross, discount),
  };
}
