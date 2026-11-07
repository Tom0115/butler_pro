import { dec, round2, moneyText } from '../../../../common/utils/money.js';
import { addDays, formatDate, parseDate } from '../../../../common/utils/date.js';

export function saleAvgWindow(now: Date): { start: Date; end: Date } {
  const today = parseDate(formatDate(now));
  return { start: addDays(today, -29), end: today };
}

export function computeSaleAvg(args: {

  totalAmount: string;
  totalQty: string;

  salePrice: string;
}): { avgUnitPrice: string | null; qty: string; deviationPct: string } {
  const qty = dec(args.totalQty);
  if (qty.lte(0) || dec(args.totalAmount).lte(0)) {

    return { avgUnitPrice: null, qty: qty.lte(0) ? '0.00' : moneyText(args.totalQty), deviationPct: '0.00' };
  }
  const avg = round2(dec(args.totalAmount).div(qty));
  const sale = dec(args.salePrice);

  const pct = sale.gt(0) ? avg.minus(sale).div(sale).times(100).toDecimalPlaces(2) : dec('0');

  const pctText = pct.isZero() ? '0.00' : `${pct.gt(0) ? '+' : ''}${pct.toFixed(2)}`;

  return { avgUnitPrice: moneyText(avg), qty: moneyText(args.totalQty), deviationPct: pctText };
}
