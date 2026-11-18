import { Money } from '../types.js';
import type { Rate } from '../types.js';
import { MoneyError } from '../errors.js';
import { dec } from '../decimal.js';
import { div, mul } from '../arithmetic.js';
import { rawOf } from '../internal/amount-registry.js';

export function taxOf(netAmount: Money, rate: Rate): Money {
  return Money.round(mul(rawOf(netAmount), rate.toRatio()));
}

export function grossOf(net: Money, tax: Money): Money {
  return net.plus(tax);
}

export function inclusiveSplit(gross: Money, rate: Rate): { net: Money; tax: Money } {
  const g = rawOf(gross);
  if (g.isNegative()) {
    throw new MoneyError('NEGATIVE_NOT_ALLOWED', 'DOMAIN', '价税合计不能为负: ' + g.toFixed(2));
  }
  if (g.isZero()) {
    return { net: Money.zero(), tax: Money.zero() };
  }
  const net = Money.round(div(g, dec('1').plus(rate.toRatio())));
  return { net, tax: gross.minus(net) };
}
