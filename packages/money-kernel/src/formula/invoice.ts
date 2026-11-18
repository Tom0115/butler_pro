import { Money } from '../types.js';
import type { Rate } from '../types.js';
import { MoneyError } from '../errors.js';
import { allocate } from './allocate.js';
import { inclusiveSplit } from './tax.js';
import { sumMoney } from './sum.js';

export interface InvoiceItem {
  netAmount: Money;
  taxAmount: Money;
  taxRate: Rate;
}

export interface InvoiceLine {
  net: Money;
  tax: Money;
  gross: Money;
}

export interface InvoiceReference {
  net: Money;
  tax: Money;
  gross: Money;
  lines: InvoiceLine[];
}

export function invoiceReference(items: InvoiceItem[], discountAmount: Money): InvoiceReference {
  if (items.length === 0) {
    return { net: Money.zero(), tax: Money.zero(), gross: Money.zero(), lines: [] };
  }
  const grosses = items.map((item) => item.netAmount.plus(item.taxAmount));
  const sumGross = sumMoney(...grosses);
  if (sumGross.isZero()) {
    return {
      net: Money.zero(),
      tax: Money.zero(),
      gross: Money.zero(),
      lines: items.map(() => ({ net: Money.zero(), tax: Money.zero(), gross: Money.zero() })),
    };
  }
  let applied = discountAmount;
  if (applied.toDecimal().isNegative()) applied = Money.zero();
  if (applied.compare(sumGross) > 0) applied = sumGross;
  if (applied.isZero()) {
    const net = sumMoney(...items.map((item) => item.netAmount));
    const tax = sumMoney(...items.map((item) => item.taxAmount));
    return {
      net,
      tax,
      gross: sumGross,
      lines: items.map((item) => ({
        net: item.netAmount,
        tax: item.taxAmount,
        gross: item.netAmount.plus(item.taxAmount),
      })),
    };
  }
  const shares = allocate(applied, grosses.map((g) => g.toDecimal()));
  const lines: InvoiceLine[] = [];
  let netSum = Money.zero();
  let taxSum = Money.zero();
  items.forEach((item, index) => {
    const netGross = grosses[index]!.minus(shares[index]!);
    if (netGross.toDecimal().isNegative()) {
      throw new MoneyError('INVARIANT_VIOLATION', 'INTERNAL', '开票参考分摊出现负净额（内部不变量被破坏）');
    }
    const split = inclusiveSplit(netGross, item.taxRate);
    netSum = netSum.plus(split.net);
    taxSum = taxSum.plus(split.tax);
    lines.push({ net: split.net, tax: split.tax, gross: split.net.plus(split.tax) });
  });
  return { net: netSum, tax: taxSum, gross: sumGross.minus(applied), lines };
}
