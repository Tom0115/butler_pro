import type { Decimal } from 'decimal.js';
import { dec, MoneyDecimal, normZero, ROUNDING, type DecInput } from './decimal.js';
import { MoneyError } from './errors.js';
import { isNegMoney, roundMoney, subMoney, sumMoney } from './values.js';
import {
  DISCOUNT_RATE_MAX_TEXT,
  DISCOUNT_RATE_MIN_TEXT,
  MONEY_ZERO_TEXT,
  RATE_MAX_TEXT,
  RATE_MIN_TEXT,
  RATE_SCALE,
} from './constants.js';

const ONE_HUNDRED = new MoneyDecimal(100);

// 率入参公卫：校验 ≤2 位小数并返回归一 Decimal（值域由各公式另判）
function assertRateScale(value: string): Decimal {
  const d = dec(value);
  if (d.decimalPlaces() > RATE_SCALE) {
    throw new MoneyError('SCALE_EXCEEDED', '率最多 ' + RATE_SCALE + ' 位小数: ' + d.toFixed(), {
      rate: d.toFixed(),
    });
  }
  return d;
}

// 折扣率域检：0–100 之外抛 RATE_OUT_OF_RANGE（0 = 全免/赠品，负折扣不合法）
export function assertDiscountRate(value: string): Decimal {
  const rate = assertRateScale(value);
  if (rate.lt(DISCOUNT_RATE_MIN_TEXT) || rate.gt(DISCOUNT_RATE_MAX_TEXT)) {
    throw new MoneyError('RATE_OUT_OF_RANGE', '折扣率须在 0–100 之间: ' + rate.toFixed(), {
      rate: rate.toFixed(),
    });
  }
  return rate;
}

// 税率域检：0–100 之外抛 RATE_OUT_OF_RANGE（0 = 不加收）
export function assertTaxRate(value: string): Decimal {
  const rate = assertRateScale(value);
  if (rate.lt(RATE_MIN_TEXT) || rate.gt(RATE_MAX_TEXT)) {
    throw new MoneyError('RATE_OUT_OF_RANGE', '税率须在 0–100 之间: ' + rate.toFixed(), {
      rate: rate.toFixed(),
    });
  }
  return rate;
}

// 折后单价 = round2(单价 × 折扣率/100)——折扣链唯一取整点
export function discountPrice(unitPrice: DecInput, discountRate: string): string {
  const rate = assertDiscountRate(discountRate);
  return roundMoney(dec(unitPrice).times(rate).div(ONE_HUNDRED));
}

// 由折后单价反算折扣率：两位 half-up 并钳入 0–100，原价为 0 返回 100.00，负单价抛错
export function discountRateOf(unitPrice: DecInput, discountedPrice: DecInput): string {
  const pre = normZero(dec(unitPrice));
  const fin = normZero(dec(discountedPrice));
  if (pre.isNegative()) {
    throw new MoneyError('NEGATIVE_NOT_ALLOWED', '折前单价不能为负: ' + pre.toFixed(), {
      unitPrice: pre.toFixed(),
    });
  }
  if (fin.isNegative()) {
    throw new MoneyError('NEGATIVE_NOT_ALLOWED', '折后单价不能为负: ' + fin.toFixed(), {
      discountedPrice: fin.toFixed(),
    });
  }
  if (pre.isZero() || fin.gte(pre)) return DISCOUNT_RATE_MAX_TEXT;
  if (fin.isZero()) return DISCOUNT_RATE_MIN_TEXT;
  const rate = normZero(fin.div(pre).times(ONE_HUNDRED).toDecimalPlaces(RATE_SCALE, ROUNDING));
  if (rate.lt(DISCOUNT_RATE_MIN_TEXT)) return DISCOUNT_RATE_MIN_TEXT;
  if (rate.gt(DISCOUNT_RATE_MAX_TEXT)) return DISCOUNT_RATE_MAX_TEXT;
  return rate.toFixed(RATE_SCALE);
}

// 收敛行折扣率：折后不得高于折前，原价为 0 归 100.00，正算等式成立保留入参率，否则反算覆盖
export function reconcileDiscountRate(
  preDiscountUnitPrice: DecInput,
  finalUnitPrice: DecInput,
  clientDiscountRate: string,
): string {
  const pre = normZero(dec(preDiscountUnitPrice));
  const fin = normZero(dec(finalUnitPrice));
  if (pre.isNegative()) {
    throw new MoneyError('NEGATIVE_NOT_ALLOWED', '折前单价不能为负: ' + pre.toFixed(), {
      preDiscountUnitPrice: pre.toFixed(),
    });
  }
  if (fin.isNegative()) {
    throw new MoneyError('NEGATIVE_NOT_ALLOWED', '折后单价不能为负: ' + fin.toFixed(), {
      finalUnitPrice: fin.toFixed(),
    });
  }
  if (fin.gt(pre)) {
    throw new MoneyError('OUT_OF_RANGE', '折后单价不能高于折前单价: ' + fin.toFixed() + ' > ' + pre.toFixed(), {
      preDiscountUnitPrice: pre.toFixed(),
      finalUnitPrice: fin.toFixed(),
    });
  }
  const rate = normZero(assertDiscountRate(clientDiscountRate)).toFixed(RATE_SCALE);
  if (pre.isZero()) return DISCOUNT_RATE_MAX_TEXT;
  if (discountPrice(pre, rate) === roundMoney(fin)) return rate;
  return discountRateOf(pre, fin);
}

// 行金额 = round2(折后单价 × 数量)，数量支持两位小数（如 0.5kg）
export function lineAmount(discountedUnitPrice: DecInput, qty: DecInput): string {
  return roundMoney(dec(discountedUnitPrice).times(dec(qty)));
}

// 价外税行税额 = round2(不含税净额 × 税率/100)，净额可为负（冲正随符号）
export function taxOf(netAmount: DecInput, taxRate: string): string {
  const rate = assertTaxRate(taxRate);
  return roundMoney(dec(netAmount).times(rate).div(ONE_HUNDRED));
}

// 整单优惠拆分：要求 0 ≤ 优惠 ≤ 折前合计，越界抛错不钳制，返回全 canonical 文本
export function splitOrderDiscount(
  gross: DecInput,
  discount: DecInput,
): { gross: string; discount: string; net: string } {
  const g = dec(gross);
  const d = dec(discount);
  if (g.isNegative()) {
    throw new MoneyError('NEGATIVE_NOT_ALLOWED', '折前金额不能为负: ' + g.toFixed(), {
      gross: g.toFixed(),
    });
  }
  if (d.isNegative()) {
    throw new MoneyError('NEGATIVE_NOT_ALLOWED', '优惠金额不能为负: ' + d.toFixed(), {
      discount: d.toFixed(),
    });
  }
  if (d.gt(g)) {
    throw new MoneyError('OUT_OF_RANGE', '优惠金额不能超过上限: ' + d.toFixed() + ' > ' + g.toFixed(), {
      discount: d.toFixed(),
      gross: g.toFixed(),
    });
  }
  return { gross: roundMoney(g), discount: roundMoney(d), net: subMoney(g, d) };
}

// 最大余数法分摊：权重 ×100 升 BigInt 分币、尾差按小数降序补 1 分，保证 Σ分摊 ≡ 总额一分不差
export function allocate(total: DecInput, weights: readonly DecInput[]): string[] {
  const t = dec(roundMoney(total));
  if (t.isNegative()) {
    throw new MoneyError('NEGATIVE_NOT_ALLOWED', '分摊总额不能为负: ' + t.toFixed(), {
      total: t.toFixed(),
    });
  }
  if (weights.length === 0) {
    throw new MoneyError('INVALID_WEIGHT', '分摊权重不能为空', { weightCount: 0 });
  }
  const ds = weights.map((w) => dec(w));
  for (const d of ds) {
    if (d.isNegative()) {
      throw new MoneyError('NEGATIVE_NOT_ALLOWED', '分摊权重不能为负: ' + d.toFixed(), {
        weight: d.toFixed(),
      });
    }
  }
  const w = ds.map((d) => {
    const cents = d.times(100);
    if (!cents.isInteger()) {
      throw new MoneyError('INVALID_WEIGHT', '分摊权重最多两位小数: ' + d.toFixed(), {
        weight: d.toFixed(),
      });
    }
    return BigInt(cents.toFixed(0));
  });
  const sumW = w.reduce<bigint>((acc, x) => acc + x, 0n);
  if (sumW <= 0n) {
    throw new MoneyError('INVALID_WEIGHT', '分摊权重之和须为正', { weightSum: sumW.toString() });
  }
  const totalCents = BigInt(t.times(100).toFixed(0));
  const shares = w.map((x) => {
    const num = x * totalCents;
    return { floor: num / sumW, frac: num % sumW };
  });
  let remainder = totalCents - shares.reduce<bigint>((acc, s) => acc + s.floor, 0n);
  if (remainder < 0n || remainder > BigInt(shares.length)) {
    throw new MoneyError('INVARIANT_VIOLATION', '分摊守恒校验失败（内部不变量被破坏）', {
      totalCents: totalCents.toString(),
      remainder: remainder.toString(),
    });
  }
  const order = shares.map((_, i) => i).sort((a, b) => {
    const fa = shares[a]!.frac;
    const fb = shares[b]!.frac;
    return fa > fb ? -1 : fa < fb ? 1 : 0;
  });
  const cents = shares.map((s) => s.floor);
  for (let i = 0; remainder > 0n; i++, remainder -= 1n) {
    cents[order[i % order.length]!] += 1n;
  }
  return cents.map((c) => roundMoney(new MoneyDecimal(c.toString()).div(100)));
}

// 含税倒挤：净额 = round2(价税 ÷ (1+税率))、税额 = 价税 − 净额，恒等 net+tax ≡ gross
function inclusiveSplit(gross: string, taxRate: string): { net: string; tax: string } {
  const rate = assertTaxRate(taxRate);
  const g = dec(gross);
  if (g.isNegative()) {
    throw new MoneyError('NEGATIVE_NOT_ALLOWED', '价税合计不能为负: ' + g.toFixed(), {
      gross: g.toFixed(),
    });
  }
  if (g.isZero()) return { net: MONEY_ZERO_TEXT, tax: MONEY_ZERO_TEXT };
  const net = roundMoney(g.div(dec('1').plus(rate.div(ONE_HUNDRED))));
  if (isNegMoney(net)) {
    throw new MoneyError('INVARIANT_VIOLATION', '含税拆分出现负净额（内部不变量被破坏）', {
      gross,
      net,
    });
  }
  const tax = subMoney(gross, net);
  if (isNegMoney(tax)) {
    throw new MoneyError('INVARIANT_VIOLATION', '含税拆分出现负税额（内部不变量被破坏）', {
      gross,
      net,
      tax,
    });
  }
  return { net, tax };
}

export interface InvoiceItemInput {
  netAmount: DecInput;
  taxAmount: DecInput;
  taxRate: string;
}

export interface InvoiceLineResult {
  net: string;
  tax: string;
  gross: string;
}

export interface InvoiceReferenceResult {
  net: string;
  tax: string;
  gross: string;
  lines: InvoiceLineResult[];
}

// 开票参考：无优惠取行快照，有优惠按行价税占比分摊 + 行内倒挤，恒等 net+tax ≡ gross ≡ 应收
export function invoiceReference(
  items: readonly InvoiceItemInput[],
  discount: DecInput,
): InvoiceReferenceResult {
  if (items.length === 0) {
    return { net: MONEY_ZERO_TEXT, tax: MONEY_ZERO_TEXT, gross: MONEY_ZERO_TEXT, lines: [] };
  }
  const grosses = items.map((item) => roundMoney(dec(item.netAmount).plus(dec(item.taxAmount))));
  const sumGross = sumMoney(grosses);
  if (sumGross === MONEY_ZERO_TEXT) {
    return {
      net: MONEY_ZERO_TEXT,
      tax: MONEY_ZERO_TEXT,
      gross: MONEY_ZERO_TEXT,
      lines: items.map(() => ({ net: MONEY_ZERO_TEXT, tax: MONEY_ZERO_TEXT, gross: MONEY_ZERO_TEXT })),
    };
  }
  const applied = splitOrderDiscount(sumGross, discount);
  if (applied.discount === MONEY_ZERO_TEXT) {
    return {
      net: sumMoney(items.map((item) => item.netAmount)),
      tax: sumMoney(items.map((item) => item.taxAmount)),
      gross: sumGross,
      lines: grosses.map((gross, index) => ({
        net: roundMoney(items[index]!.netAmount),
        tax: roundMoney(items[index]!.taxAmount),
        gross,
      })),
    };
  }
  const shares = allocate(applied.discount, grosses);
  const lines: InvoiceLineResult[] = [];
  let netSum = new MoneyDecimal(0);
  let taxSum = new MoneyDecimal(0);
  items.forEach((item, index) => {
    const netGross = subMoney(grosses[index]!, shares[index]!);
    if (isNegMoney(netGross)) {
      throw new MoneyError('INVARIANT_VIOLATION', '开票参考分摊出现负净额（内部不变量被破坏）', {
        itemIndex: index,
        netGross,
      });
    }
    const split = inclusiveSplit(netGross, item.taxRate);
    netSum = netSum.plus(dec(split.net));
    taxSum = taxSum.plus(dec(split.tax));
    lines.push({ net: split.net, tax: split.tax, gross: sumMoney([split.net, split.tax]) });
  });
  return { net: roundMoney(netSum), tax: roundMoney(taxSum), gross: applied.net, lines };
}
