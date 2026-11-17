import { SALES_ORDER_STATUS } from '@butler/api-contracts';
import { Prisma } from '../../../generated/prisma-client/client.js';

export function lastPriceRowsSql(customerId: number, productIds: number[]): Prisma.Sql {
  return Prisma.sql`
    SELECT DISTINCT ON (soi.product_id)
      soi.product_id, soi.final_unit_price AS unit_price, soi.qty, so.sale_date, so.order_no
    FROM sales_order_items soi
    JOIN sales_orders so ON so.id = soi.sales_order_id
    WHERE so.customer_id = ${BigInt(customerId)}
      AND so.status = ${SALES_ORDER_STATUS.COMPLETED}::"SalesOrderStatus"
      AND soi.product_id IN (${Prisma.join(productIds.map((id) => BigInt(id)))})
    ORDER BY soi.product_id, so.sale_date DESC, so.id DESC, soi.id DESC
  `;
}
