import { ERR } from '@butler/api-contracts';
import { dec, moneyText, round2, sub, type DecInput } from '../../../common/utils/money.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';

export function applyOrderDiscount(grossInput: DecInput, discountInput: DecInput): {
  gross: string;
  discount: string;
  net: string;
} {
  const gross = round2(grossInput);
  if (gross.isNegative()) {
    throw new BizException(ERR.VALIDATION.FAILED, '折前金额不能为负');
  }
  let discount = round2(discountInput);
  if (discount.isNegative()) discount = dec('0');
  if (discount.gt(gross)) discount = gross;
  return {
    gross: moneyText(gross),
    discount: moneyText(discount),
    net: moneyText(sub(gross, discount)),
  };
}
