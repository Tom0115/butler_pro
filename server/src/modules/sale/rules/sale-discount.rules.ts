import { dec, moneyText, round2, sub, type DecInput } from '../../../common/utils/money.js';


export function applyOrderDiscount(grossInput: DecInput, discountInput: DecInput): {
  gross: string;
  discount: string;
  net: string;
} {
  const gross = round2(grossInput);
  let discount = round2(discountInput);
  if (discount.isNegative()) discount = dec('0');
  if (discount.gt(gross)) discount = gross;
  return {
    gross: moneyText(gross),
    discount: moneyText(discount),
    net: moneyText(sub(gross, discount)),
  };
}
