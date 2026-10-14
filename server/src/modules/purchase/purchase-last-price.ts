import { Prisma } from '../../generated/prisma-client/client.js';

/**
 * 最近进货价查询（进货开单录价参考，2026-10-13）：
 * 商品集 → 每品最近一行进货明细（纯事实参考，不回写商品档案——档案价纯人工，用户定稿）。
 *
 * 口径（契约 PurchaseLastPriceQuerySchema 头注释同源）：
 * - 仅 completed 单：作废进货未发生不参与
 * - "最近" = 单据 id 倒序（开单即入库、id 单调）；DISTINCT ON (product_id) 一次扫出
 *   每品首行，ORDER BY 首列必须与 DISTINCT ON 列一致；同单同品多行取最末（pi.id DESC）
 * - 对齐 sale-last-price.ts 同款范式（sale 侧 33 万行实测 0.02-0.04ms）
 *
 * 安全：productIds 经 Prisma 参数位传入（zod 契约已锁 int 与上限 50），
 * IN 列表用 Prisma.join 展开——无任何拼接文本。
 */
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
