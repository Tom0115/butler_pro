-- ============================================================================
-- 金额链路对账脚本（只读）：上线前与每次金额口径改动后执行，两组差异必须全为 0 行。
-- 用法：psql "$DATABASE_URL" -f server/scripts/money-reconcile.sql
-- 2026-10-04 精简：付款状态/往来余额两式随资金域退役，保留 ①④。
-- ============================================================================

-- ① 库存恒等式（A1）：inventories.qty 必须恒等于 Σ inventory_records.change_qty
SELECT p.code, p.name, i.qty AS book_qty, COALESCE(s.flow_qty, 0) AS flow_qty
FROM inventories i
JOIN products p ON p.id = i.product_id
LEFT JOIN (
  SELECT product_id, SUM(change_qty) AS flow_qty
  FROM inventory_records
  GROUP BY product_id
) s ON s.product_id = i.product_id
WHERE i.qty <> COALESCE(s.flow_qty, 0);

-- ② 销售价税恒等式（2026-09-26 价外税口径，任一状态的单据都必须满足）：
-- tax_total = Σ行税额 且 total_amount + discount_amount = Σ行(金额 + 税额)
-- （应收 = 价税合计 − 优惠；两式同时守住表头冗余与应收构成链）
SELECT o.order_no, o.status::text AS status,
       o.total_amount, o.tax_total, o.discount_amount,
       COALESCE(s.item_tax, 0) AS item_tax,
       COALESCE(s.item_gross, 0) AS item_gross
FROM sales_orders o
LEFT JOIN (
  SELECT sales_order_id, SUM(tax_amount) AS item_tax, SUM(amount + tax_amount) AS item_gross
  FROM sales_order_items
  GROUP BY sales_order_id
) s ON s.sales_order_id = o.id
WHERE o.tax_total <> COALESCE(s.item_tax, 0)
   OR (o.total_amount + o.discount_amount) <> COALESCE(s.item_gross, 0);
