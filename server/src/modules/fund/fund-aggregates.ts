import { Prisma } from '../../generated/prisma-client/client.js';




export interface CustomerFundsTotals {
  creditSales: string;
  creditReturns: string;
  received: string;
  balance: string;
}

export function creditSalesSumSql(customerIds: bigint[]): Prisma.Sql {
  return Prisma.sql`
    SELECT customer_id, COALESCE(SUM(total_amount), 0)::text AS total
    FROM sales_orders
    WHERE settlement = 'credit' AND status = 'completed'
      AND customer_id IN (${Prisma.join(customerIds)})
    GROUP BY customer_id
  `;
}

export function creditReturnsSumSql(customerIds: bigint[]): Prisma.Sql {
  return Prisma.sql`
    SELECT customer_id, COALESCE(SUM(return_amount), 0)::text AS total
    FROM sale_return_orders
    WHERE settlement = 'credit' AND status = 'completed'
      AND customer_id IN (${Prisma.join(customerIds)})
    GROUP BY customer_id
  `;
}


export function paymentsSumSql(customerIds: bigint[]): Prisma.Sql {
  return Prisma.sql`
    SELECT customer_id, COALESCE(SUM(amount + write_off_amount), 0)::text AS total
    FROM payments
    WHERE status = 'completed'
      AND customer_id IN (${Prisma.join(customerIds)})
    GROUP BY customer_id
  `;
}

export function openingDebtsSumSql(customerIds: bigint[]): Prisma.Sql {
  return Prisma.sql`
    SELECT customer_id, COALESCE(SUM(amount), 0)::text AS total
    FROM opening_debts
    WHERE status = 'completed'
      AND customer_id IN (${Prisma.join(customerIds)})
    GROUP BY customer_id
  `;
}


export function debtCustomerIdsSql(): Prisma.Sql {
  return Prisma.sql`
    SELECT c.id
    FROM customers c
    LEFT JOIN (
      SELECT customer_id, COALESCE(SUM(total_amount), 0) AS sales_sum
      FROM sales_orders WHERE settlement = 'credit' AND status = 'completed'
      GROUP BY customer_id
    ) s ON s.customer_id = c.id
    LEFT JOIN (
      SELECT customer_id, COALESCE(SUM(return_amount), 0) AS return_sum
      FROM sale_return_orders WHERE settlement = 'credit' AND status = 'completed'
      GROUP BY customer_id
    ) r ON r.customer_id = c.id
    LEFT JOIN (
      SELECT customer_id, COALESCE(SUM(amount + write_off_amount), 0) AS paid_sum
      FROM payments WHERE status = 'completed'
      GROUP BY customer_id
    ) p ON p.customer_id = c.id
    LEFT JOIN (
      SELECT customer_id, COALESCE(SUM(amount), 0) AS opening_sum
      FROM opening_debts WHERE status = 'completed'
      GROUP BY customer_id
    ) o ON o.customer_id = c.id
    WHERE COALESCE(s.sales_sum, 0) - COALESCE(r.return_sum, 0) - COALESCE(p.paid_sum, 0)
        + COALESCE(o.opening_sum, 0) > 0
  `;
}
