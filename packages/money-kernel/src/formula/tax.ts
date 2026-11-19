import { Money } from '../types.js';
import type { Rate } from '../types.js';
import { MoneyError } from '../errors.js';
import { dec, type DecInput } from '../decimal.js';
import { div, mul } from '../arithmetic.js';

// 税额：净额 × 税率。净额可为负（冲正/红字），税额随符号；开票要求净额非负由业务层保证
export function taxOf(netAmount: Money, rate: Rate): Money {
  return Money.round(mul(netAmount.toDecimal(), rate.toRatio()));
}

export function taxOfRaw(amount: DecInput, ratePercent: number): Money {
  return Money.round(mul(dec(amount), dec(String(ratePercent)).div(100)));
}

// 价税合计：净额 + 税额
export function grossOf(net: Money, tax: Money): Money {
  return net.plus(tax);
}

// 含税倒挤：net = round2(gross / (1+税率))，tax = gross - net（减法倒挤保证恒等）；
// 极小金额下 net 舍入可能使 tax=0，但 net + tax ≡ gross 仍成立
export function inclusiveSplit(gross: Money, rate: Rate): { net: Money; tax: Money } {
  const g = gross.toDecimal();
  if (g.isNegative()) {
    throw new MoneyError('NEGATIVE_NOT_ALLOWED', '价税合计不能为负: ' + gross.toWire(), { gross: gross.toWire() });
  }
  if (g.isZero()) {
    return { net: Money.zero(), tax: Money.zero() };
  }
  const net = Money.round(div(g, dec('1').plus(rate.toRatio())));
  if (net.isNegative()) {
    throw new MoneyError('INVARIANT_VIOLATION', '含税拆分出现负净额（内部不变量被破坏）', {
      gross: gross.toWire(),
      net: net.toWire(),
    });
  }
  const tax = gross.minus(net);
  if (tax.isNegative()) {
    throw new MoneyError('INVARIANT_VIOLATION', '含税拆分出现负税额（内部不变量被破坏）', {
      gross: gross.toWire(),
      net: net.toWire(),
      tax: tax.toWire(),
    });
  }
  return { net, tax };
}
