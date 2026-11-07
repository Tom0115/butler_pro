import { Prisma } from '../../generated/prisma-client/client.js';
import { formatDate } from './date.js';




const SCOPES = {
  sales_orders: 'XS',
  sale_return_orders: 'TH',
  stocktakings: 'PD',
  purchase_orders: 'CG',
  payments: 'SK',
  opening_debts: 'QC',
} as const;

type OrderNoTable = keyof typeof SCOPES;

function pad(n: number): string {
  return String(n).padStart(4, '0');
}


export function isUniqueConflict(e: unknown): boolean {
  return (
    e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002'
  );
}


export async function nextOrderNo(
  db: Prisma.TransactionClient | { $queryRaw: Prisma.TransactionClient['$queryRaw'] },
  table: OrderNoTable,

  _prefix?: string,
): Promise<string> {
  const scope = SCOPES[table];

  const day = formatDate(new Date());

  const rows = await db.$queryRaw<Array<{ seq: number }>>`
    INSERT INTO order_no_counters (scope, day, seq)
    VALUES (${scope}, ${day}::date, 1)
    ON CONFLICT (scope, day)
    DO UPDATE SET seq = order_no_counters.seq + 1
    RETURNING seq
  `;
  const seq = rows[0]?.seq;
  if (seq == null) {

    throw new Error(`单号计数器未返回序号（scope=${scope} day=${day}）`);
  }
  return `${scope}${day.replace(/-/g, '')}-${pad(seq)}`;
}
