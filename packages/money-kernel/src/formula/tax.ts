import { Money } from '../types.js';
import type { Rate } from '../types.js';
import { MoneyError } from '../errors.js';
import { dec } from '../decimal.js';
import { div, mul } from '../arithmetic.js';

export function taxOf(netAmount: Money, rate: Rate): Money {
  return Money.round(mul(netAmount.toDecimal(), rate.toRatio()));
}

export function grossOf(net: Money, tax: Money): Money {
  return net.plus(tax);
}

export function inclusiveSplit(gross: Money, rate: Rate): { net: Money; tax: Money } {
  const g = gross.toDecimal();
  if (g.isNegative()) {
    throw new MoneyError('NEGATIVE_NOT_ALLOWED', '价税合计不能为负: ' + g.toFixed(2), { gross: g.toFixed(2) });
  }
  if (g.isZero()) {
    return { net: Money.zero(), tax: Money.zero() };
  }
  const net = Money.round(div(g, dec('1').plus(rate.toRatio())));
  return { net, tax: gross.minus(net) };
}
