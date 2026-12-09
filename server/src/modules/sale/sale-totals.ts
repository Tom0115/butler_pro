import {
  exactMoney,
  exactQuantity,
  isNegDecimal,
  MoneyError,
  splitOrderDiscount,
  sumMoney,
  sumQuantity,
} from '@butler/money-kernel';

export type SaleAmountLine = {
  readonly lineAmount: string;
  readonly taxAmount: string;
};

export type SaleQtyLine = {
  readonly qty: string;
};

export type SaleGrossTotals = {
  readonly subtotal: string;
  readonly taxTotal: string;
  readonly gross: string;
};

export type SaleOrderTotals = SaleGrossTotals & {
  readonly discount: string;
  readonly totalAmount: string;
};

function requireNonNegativeMoney(value: string, label: string, field: string): string {
  const normalized = exactMoney(value);
  if (isNegDecimal(normalized)) {
    throw new MoneyError('NEGATIVE_NOT_ALLOWED', `${label}不能为负: ${normalized}`, {
      [field]: normalized,
    });
  }
  return normalized;
}

function requireNonNegativeQuantity(value: string, label: string, field: string): string {
  const normalized = exactQuantity(value);
  if (isNegDecimal(normalized)) {
    throw new MoneyError('NEGATIVE_NOT_ALLOWED', `${label}不能为负: ${normalized}`, {
      [field]: normalized,
    });
  }
  return normalized;
}

export function summarizeSaleAmounts(lines: readonly SaleAmountLine[]): SaleGrossTotals {
  const lineAmounts: string[] = [];
  const taxAmounts: string[] = [];
  for (const line of lines) {
    lineAmounts.push(requireNonNegativeMoney(line.lineAmount, '行金额', 'lineAmount'));
    taxAmounts.push(requireNonNegativeMoney(line.taxAmount, '行税额', 'taxAmount'));
  }
  const subtotal = sumMoney(lineAmounts);
  const taxTotal = sumMoney(taxAmounts);
  return { subtotal, taxTotal, gross: sumMoney([subtotal, taxTotal]) };
}

export function calculateSaleOrderTotals(
  lines: readonly SaleAmountLine[],
  discountAmount: string,
): SaleOrderTotals {
  const { subtotal, taxTotal, gross } = summarizeSaleAmounts(lines);
  const { discount, net } = splitOrderDiscount(gross, discountAmount);
  return { subtotal, taxTotal, gross, discount, totalAmount: net };
}

export function calculateSaleReturnAmount(lines: readonly SaleAmountLine[]): string {
  return summarizeSaleAmounts(lines).gross;
}

export function sumSaleQty(items: readonly SaleQtyLine[]): string {
  const qtys = items.map((item) => requireNonNegativeQuantity(item.qty, '行数量', 'qty'));
  return sumQuantity(qtys);
}
