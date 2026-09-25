import { Prisma } from '../../generated/prisma-client/client.js';

/**
 * 最近成交价查询（REQUIREMENTS 3.3，2026-09-24）：客户×商品集 → 每品最近一行成交明细。
 *
 * 口径（契约 SaleLastPriceQuerySchema 头注释同源）：
 * - 仅 completed 单：pending 未出库可改价、cancelled 交易未发生，均不算成交
 * - "最近" = 单据 id 倒序（出库即完成、id 单调，与 completed_at 序一致；id 索引短路依赖，
 *   2026-09-24 压测：33 万行明细/热销品 4.5 万行成交实测 0.02-0.04ms，十年量级推算 <100ms）
 * - DISTINCT ON (product_id) 一次扫出每品首行；ORDER BY 首列必须与 DISTINCT ON 列一致
 * - 明细行倒序取最后一行（同单同品多行时取最末），tie-breaker soi.id DESC
 *
 * 安全：customerId/productIds 全部经 Prisma 参数位传入（zod 契约已锁 int 与上限 50），
 * IN 列表用 Prisma.join 展开——无任何拼接文本。
 */
export function lastPriceRowsSql(customerId: number, productIds: number[]): Prisma.Sql {
  return Prisma.sql`
    SELECT DISTINCT ON (soi.product_id)
      soi.product_id, soi.unit_price, soi.qty, so.sale_date, so.order_no, soi.invoiced
    FROM sales_order_items soi
    JOIN sales_orders so ON so.id = soi.sales_order_id
    WHERE so.customer_id = ${BigInt(customerId)}
      AND so.status = 'completed'
      AND soi.product_id IN (${Prisma.join(productIds.map((id) => BigInt(id)))})
    ORDER BY soi.product_id, so.id DESC, soi.id DESC
  `;
}
