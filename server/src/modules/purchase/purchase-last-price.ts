import { Prisma } from '../../generated/prisma-client/client.js';

export function lastPurchasePriceRowsSql(productIds: number[]): Prisma.Sql {
  return Prisma.sql`
    SELECT DISTINCT ON (pii.product_id)
      pii.product_id, pii.purchase_unit_price, pii.qty, po.purchase_date, po.order_no
    FROM purchase_items pii
    JOIN purchase_orders po ON po.id = pii.purchase_id
    WHERE po.status = 'completed'
      AND pii.product_id IN (${Prisma.join(productIds.map((id) => BigInt(id)))})
    ORDER BY pii.product_id, po.id DESC, pii.id DESC
  `;
}
