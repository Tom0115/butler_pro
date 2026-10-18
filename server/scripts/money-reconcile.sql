-- ============================================================================
-- 金额/数量链路对账脚本（只读）：上线前与每次口径改动后执行，全部查询必须 0 行。
-- 用法：psql "$DATABASE_URL" -f server/scripts/money-reconcile.sql
-- ① 库存恒等式 ② 销售价税恒等式 ③ 退货退款恒等式 ④ 进货金额恒等式 ⑤ 流水结存链 ⑥ 散客恒现结
-- 为什么不查「客户往来余额」：余额无存储字段，本身即四类流水聚合的定义（fund-aggregates.ts），
-- 用 SQL 再算一遍是与自己比对（恒真）——真正的防线是全流水推导零存储（改即生效自动纠偏）。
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

-- ② 销售价税恒等式（价外税口径，任一状态的单据都必须满足）：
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

-- ③ 退货退款恒等式：sale_return_orders.return_amount = Σ行(amount + tax_amount)
SELECT o.return_no, o.status::text AS status, o.return_amount,
       COALESCE(s.item_gross, 0) AS item_gross
FROM sale_return_orders o
LEFT JOIN (
  SELECT return_order_id, SUM(amount + tax_amount) AS item_gross
  FROM sale_return_items
  GROUP BY return_order_id
) s ON s.return_order_id = o.id
WHERE o.return_amount <> COALESCE(s.item_gross, 0);

-- ④ 进货金额恒等式：purchase_orders.total_amount = Σ purchase_items.amount
SELECT o.order_no, o.status::text AS status, o.total_amount,
       COALESCE(s.item_amount, 0) AS item_amount
FROM purchase_orders o
LEFT JOIN (
  SELECT purchase_id, SUM(amount) AS item_amount
  FROM purchase_items
  GROUP BY purchase_id
) s ON s.purchase_id = o.id
WHERE o.total_amount <> COALESCE(s.item_amount, 0);

-- ⑤ 流水结存链（① 只守端点）：每条流水的 after_qty 必须等于该商品按 id 升序的 change_qty 累计
SELECT t.id, t.product_id, t.after_qty, t.running
FROM (
  SELECT id, product_id, after_qty,
         SUM(change_qty) OVER (PARTITION BY product_id ORDER BY id) AS running
  FROM inventory_records
) t
WHERE t.after_qty <> t.running;

-- ⑥ 散客恒现结（C1）：customer_id 为空的销售/退货单 settlement 必须为 cash
SELECT 'sales' AS src, order_no AS doc_no, settlement::text FROM sales_orders
WHERE customer_id IS NULL AND settlement <> 'cash'
UNION ALL
SELECT 'return', return_no, settlement::text FROM sale_return_orders
WHERE customer_id IS NULL AND settlement <> 'cash';
