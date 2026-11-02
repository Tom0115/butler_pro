import { Prisma } from '../../generated/prisma-client/client.js';

// 最近进货价查询：商品集 → 每品最近一行进货明细（纯事实参考，不回写商品档案）。只算 completed 单（作废进货未发生）；「最近」= 单据 id 倒序（开单即入库、id 单调），DISTINCT ON (product_id) 且 ORDER BY 首列须与之一致，同单同品多行取最末；productIds 只走 Prisma 参数位（契约已锁 int 与上限 50）。
export function lastPurchasePriceRowsSql(productIds: number[]): Prisma.Sql {
  return Prisma.sql`
    SELECT DISTINCT ON (pii.product_id)
      pii.product_id, pii.unit_price, pii.qty, po.purchase_date, po.order_no
    FROM purchase_items pii
    JOIN purchase_orders po ON po.id = pii.purchase_id
    WHERE po.status = 'completed'
      AND pii.product_id IN (${Prisma.join(productIds.map((id) => BigInt(id)))})
    ORDER BY pii.product_id, po.id DESC, pii.id DESC
  `;
}
