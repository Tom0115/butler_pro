import type Decimal from 'decimal.js';
import { add, dec, invoiceReference, moneyText, sub, type DecInput } from '../../common/utils/money.js';
import { logger } from '../../common/logger/index.js';



export type SalesGroupBy = 'day' | 'product' | 'customer';


export interface SalesReportPlainRow {
  k: string;
  cnt: number;
  net: string;
  tax: string;
}


export interface SalesReportContribution {
  key: string;
  net: DecInput;
  tax: DecInput;

  orderId: string;
}

interface Bucket {
  net: Decimal;
  tax: Decimal;
  orderIds: Set<string>;

  plainCount: number;
}


export function buildSalesReport(
  plain: readonly SalesReportPlainRow[],
  contributions: readonly SalesReportContribution[],
  groupBy: SalesGroupBy,
): Array<{ key: string; orderCount: number; salesAmount: string; taxAmount: string }> {
  const buckets = new Map<string, Bucket>();
  const bucketOf = (key: string): Bucket => {
    let b = buckets.get(key);
    if (!b) {
      b = { net: dec('0'), tax: dec('0'), orderIds: new Set(), plainCount: 0 };
      buckets.set(key, b);
    }
    return b;
  };

  for (const r of plain) {
    const b = bucketOf(r.k);

    b.net = add(b.net, r.net);
    b.tax = add(b.tax, r.tax);
    b.plainCount += r.cnt;
  }

  for (const c of contributions) {
    const b = bucketOf(c.key);
    b.net = add(b.net, c.net);
    b.tax = add(b.tax, c.tax);
    b.orderIds.add(c.orderId);
  }

  const rows = [...buckets.entries()].map(([key, b]) => {

    if (b.net.isNegative()) {
      logger.warn(`销售报表净额为负（疑似脏数据）：key=${key} net=${b.net.toFixed(2)}`);
    }
    if (b.tax.isNegative()) {
      logger.warn(`销售报表税额为负（疑似脏数据）：key=${key} tax=${b.tax.toFixed(2)}`);
    }
    return {
      key,
      orderCount: b.plainCount + b.orderIds.size,
      salesAmount: moneyText(b.net.isNegative() ? '0' : b.net),
      taxAmount: moneyText(b.tax.isNegative() ? '0' : b.tax),
      _net: b.net,
    };
  });


  rows.sort((a, b) =>
    groupBy === 'day'
      ? a.key.localeCompare(b.key)
      : b._net.cmp(a._net) !== 0
        ? b._net.cmp(a._net)
        : a.key.localeCompare(b.key),
  );

  return rows.map(({ _net, ...row }) => row);
}


export function contributionsOfDiscountedOrder(args: {
  orderId: string;

  orderKey: string | null;
  items: ReadonlyArray<{ amount: DecInput; taxAmount: DecInput; taxRate: number; productKey: string }>;
  discount: DecInput;
}): SalesReportContribution[] {
  const ref = invoiceReference(
    args.items.map((i) => ({ amount: i.amount, taxAmount: i.taxAmount, taxRate: i.taxRate })),
    args.discount,
  );
  return args.items.map((item, idx) => {
    const line = ref.lines[idx]!;
    return {
      key: args.orderKey ?? item.productKey,
      net: line.net,
      tax: line.tax,
      orderId: args.orderId,
    };
  });
}


export function netPlusTaxEquals(net: DecInput, tax: DecInput, receivable: DecInput): boolean {
  return sub(add(net, tax), receivable).isZero();
}
