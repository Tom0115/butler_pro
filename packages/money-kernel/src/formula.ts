import type { Decimal } from 'decimal.js';
import { dec, MoneyDecimal, normZero, ROUNDING, type DecInput } from './decimal.js';
import { MoneyError } from './errors.js';
import {
  cmpDecimal,
  exactMoney,
  exactRate,
  isNegDecimal,
  roundMoney,
  subMoney,
  sumMoney,
} from './values.js';
import {
  DISCOUNT_RATE_MAX_TEXT,
  DISCOUNT_RATE_MIN_TEXT,
  MONEY_ZERO_TEXT,
  RATE_SCALE,
} from './constants.js';

const ONE_HUNDRED = new MoneyDecimal(100);

// 率入参归一：经 exactRate 单源校验（位数 + 0–100）后转回 Decimal 供公式计算
function rateOf(value: string, label: string): Decimal {
  return dec(exactRate(value, label));
}

// 折后单价 = round2(单价 × 折扣率/100)——折扣链唯一取整点
export function discountPrice(unitPrice: DecInput, discountRate: string): string {
  const rate = rateOf(discountRate, '折扣率');
  return roundMoney(dec(unitPrice).times(rate).div(ONE_HUNDRED));
}

// 非负值公卫：归一 -0 并在负值时抛 NEGATIVE_NOT_ALLOWED（对位数容错，供录入联动类公式使用）
function assertNonNegative(value: DecInput, label: string, field: string): Decimal {
  const d = normZero(dec(value));
  if (isNegDecimal(d)) {
    throw new MoneyError('NEGATIVE_NOT_ALLOWED', `${label}不能为负: ${d.toFixed()}`, {
      [field]: d.toFixed(),
    });
  }
  return d;
}

// 非负金额严格归一：exactMoney 单源校验（位数 + 量级）后拒负值，出口 canonical 文本（单据级派生公式的入参闸门）
function requireNonNegativeMoney(value: DecInput, label: string, field: string): string {
  const text = exactMoney(value);
  if (isNegDecimal(text)) {
    throw new MoneyError('NEGATIVE_NOT_ALLOWED', `${label}不能为负: ${text}`, {
      [field]: text,
    });
  }
  return text;
}

// 由折后单价反算折扣率：两位 half-up，原价为 0 或折后不低于原价返回 100.00，负单价抛错
export function discountRateOf(preDiscountUnitPrice: DecInput, finalUnitPrice: DecInput): string {
  const pre = assertNonNegative(preDiscountUnitPrice, '折前单价', 'preDiscountUnitPrice');
  const fin = assertNonNegative(finalUnitPrice, '折后单价', 'finalUnitPrice');
  if (pre.isZero() || fin.gte(pre)) return DISCOUNT_RATE_MAX_TEXT;
  if (fin.isZero()) return DISCOUNT_RATE_MIN_TEXT;
  return normZero(fin.div(pre).times(ONE_HUNDRED).toDecimalPlaces(RATE_SCALE, ROUNDING)).toFixed(
    RATE_SCALE,
  );
}

// 收敛行折扣率：折后不得高于折前（业务规则违规，非值域问题），原价为 0 归 100.00，正算等式成立保留入参率，否则反算覆盖
export function reconcileDiscountRate(
  preDiscountUnitPrice: DecInput,
  finalUnitPrice: DecInput,
  clientDiscountRate: string,
): string {
  const pre = assertNonNegative(preDiscountUnitPrice, '折前单价', 'preDiscountUnitPrice');
  const fin = assertNonNegative(finalUnitPrice, '折后单价', 'finalUnitPrice');
  if (fin.gt(pre)) {
    throw new MoneyError(
      'RULE_VIOLATION',
      '折后单价不能高于折前单价: ' + fin.toFixed() + ' > ' + pre.toFixed(),
      {
        preDiscountUnitPrice: pre.toFixed(),
        finalUnitPrice: fin.toFixed(),
      },
    );
  }
  const rate = exactRate(clientDiscountRate, '折扣率');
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
  const rate = rateOf(taxRate, '税率');
  return roundMoney(dec(netAmount).times(rate).div(ONE_HUNDRED));
}

// 整单优惠拆分：入参严格归一后把优惠钳进 [0, 折前金额]（越上限不报错），恒等 gross − discount ≡ net，返回全 canonical 文本
export function splitOrderDiscount(
  gross: DecInput,
  discount: DecInput,
): { gross: string; discount: string; net: string } {
  const grossText = requireNonNegativeMoney(gross, '折前金额', 'gross');
  let discountText = requireNonNegativeMoney(discount, '优惠金额', 'discount');
  if (cmpDecimal(discountText, grossText) > 0) discountText = grossText;
  return { gross: grossText, discount: discountText, net: subMoney(grossText, discountText) };
}

// 最大余数法分摊：权重 ×100 升 BigInt 分币、尾差按小数降序补 1 分，保证 Σ分摊 ≡ 总额一分不差
export function allocate(total: DecInput, weights: readonly DecInput[]): string[] {
  const t = assertNonNegative(roundMoney(total), '分摊总额', 'total');
  if (weights.length === 0) {
    throw new MoneyError('INVALID_WEIGHT', '分摊权重不能为空', { weightCount: 0 });
  }
  const ds = weights.map((w) => assertNonNegative(w, '分摊权重', 'weight'));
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
  const rate = rateOf(taxRate, '税率');
  const g = assertNonNegative(gross, '价税合计', 'gross');
  if (g.isZero()) return { net: MONEY_ZERO_TEXT, tax: MONEY_ZERO_TEXT };
  const net = roundMoney(g.div(dec('1').plus(rate.div(ONE_HUNDRED))));
  if (isNegDecimal(net)) {
    throw new MoneyError('INVARIANT_VIOLATION', '含税拆分出现负净额（内部不变量被破坏）', {
      gross,
      net,
    });
  }
  const tax = subMoney(gross, net);
  if (isNegDecimal(tax)) {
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

// 开票参考：入参先整体严格校验（金额 canonical 且非负、税率合法），无优惠取行快照，有优惠按行价税占比分摊 + 行内倒挤，恒等 net+tax ≡ gross ≡ 应收
export function invoiceReference(
  items: readonly InvoiceItemInput[],
  discount: DecInput,
): InvoiceReferenceResult {
  const rows = items.map((item) => {
    const net = requireNonNegativeMoney(item.netAmount, '不含税金额', 'netAmount');
    const tax = requireNonNegativeMoney(item.taxAmount, '税额', 'taxAmount');
    return { net, tax, taxRate: exactRate(item.taxRate, '税率'), gross: sumMoney([net, tax]) };
  });
  const sumGross = sumMoney(rows.map((row) => row.gross));
  const applied = splitOrderDiscount(sumGross, discount);
  if (applied.discount === MONEY_ZERO_TEXT) {
    return {
      net: sumMoney(rows.map((row) => row.net)),
      tax: sumMoney(rows.map((row) => row.tax)),
      gross: sumGross,
      lines: rows.map((row) => ({ net: row.net, tax: row.tax, gross: row.gross })),
    };
  }
  const shares = allocate(
    applied.discount,
    rows.map((row) => row.gross),
  );
  const lines = rows.map((row, index) => {
    const netGross = subMoney(row.gross, shares[index]!);
    if (isNegDecimal(netGross)) {
      throw new MoneyError('INVARIANT_VIOLATION', '开票参考分摊出现负净额（内部不变量被破坏）', {
        itemIndex: index,
        netGross,
      });
    }
    const split = inclusiveSplit(netGross, row.taxRate);
    return { net: split.net, tax: split.tax, gross: sumMoney([split.net, split.tax]) };
  });
  return {
    net: sumMoney(lines.map((line) => line.net)),
    tax: sumMoney(lines.map((line) => line.tax)),
    gross: applied.net,
    lines,
  };
}
