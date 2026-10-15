import { Prisma } from '../../generated/prisma-client/client.js';

/**
 * 客户往来账聚合查询（资金域 2026-10-13；2026-10-15 上生产补齐）：
 * 按客户聚合四类流水——赊账销售应收（sales_orders，settlement=credit、completed）、
 * 赊账退货冲减（sale_return_orders，同口径）、有效收款及其单上优惠（payments，
 * completed）、期初欠款（opening_debts，completed）。
 * 余额 = 应收 − 退货 − (收款 + 收款优惠) + 期初，全部推导零存储（无余额字段，
 * A1 同构：差异即 bug）。
 *
 * 安全：customerIds 经 Prisma 参数位 + Prisma.join 展开（zod 已锁 int），无拼接文本。
 */

/** 单客户四类合计（canonical 文本） */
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

/** 收款合计含单上优惠（write_off_amount）——两者都是余额冲减项，恒等式合并计 */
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

/** 有欠款（余额 > 0）的客户 id 集（客户列表「有欠款」筛选用） */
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
