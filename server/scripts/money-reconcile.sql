-- ============================================================================
-- 金额/数量链路对账脚本（只读）：上线前与每次口径改动后执行。
--
-- ⚠️ 本文件由 `pnpm --filter @butler/server reconcile:emit` 生成，请勿手改。
--    改恒等式请改 scripts/money-reconcile.ts 的 CHECKS，再重新 emit。
--    （`pnpm --filter @butler/server reconcile:check` 会校验两者一致）
--
-- 两种用法：
--  1) 人看明细（列出违规行）：
--     docker compose exec -T postgres psql -U butler_app -d butler \
--       -v ON_ERROR_STOP=1 -f - < server/scripts/money-reconcile.sql
--  2) 自动判定（有差异即非 0 退出，cron/CI 用）：
--     scripts/money-reconcile.sh  （或 .ps1，内部就是第 1 种用法 + 看退出码）
--
-- 末尾 DO 块会逐式数差异行；任一非 0 即 RAISE EXCEPTION → psql 非 0 退出。
--
-- 共 10 式：① ② ③ ④ ⑤ ⑥ ⑦ ⑧ ⑨ ⑩
-- ============================================================================

-- ① 库存恒等式：inventories.qty = Σ inventory_records.change_qty
SELECT p.code, p.name, i.qty AS book_qty, COALESCE(s.flow_qty, 0) AS flow_qty
FROM inventories i
JOIN products p ON p.id = i.product_id
LEFT JOIN (
  SELECT product_id, SUM(change_qty) AS flow_qty
  FROM inventory_records
  GROUP BY product_id
) s ON s.product_id = i.product_id
WHERE i.qty <> COALESCE(s.flow_qty, 0);

-- ② 销售价税恒等式：tax_total = Σ行税额 且 total+discount = Σ行(amount+tax)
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

-- ③ 退货退款恒等式：return_amount = Σ行(amount+tax)
SELECT o.return_no, o.status::text AS status, o.return_amount,
       COALESCE(s.item_gross, 0) AS item_gross
FROM sale_return_orders o
LEFT JOIN (
  SELECT return_order_id, SUM(amount + tax_amount) AS item_gross
  FROM sale_return_items
  GROUP BY return_order_id
) s ON s.return_order_id = o.id
WHERE o.return_amount <> COALESCE(s.item_gross, 0);

-- ④ 进货金额恒等式：total_amount = Σ行 amount
SELECT o.order_no, o.status::text AS status, o.total_amount,
       COALESCE(s.item_amount, 0) AS item_amount
FROM purchase_orders o
LEFT JOIN (
  SELECT purchase_id, SUM(amount) AS item_amount
  FROM purchase_items
  GROUP BY purchase_id
) s ON s.purchase_id = o.id
WHERE o.total_amount <> COALESCE(s.item_amount, 0);

-- ⑤ 流水结存链：after_qty = 该商品按 id 的累计 change_qty
SELECT t.id, t.product_id, t.after_qty, t.running
FROM (
  SELECT id, product_id, after_qty,
         SUM(change_qty) OVER (PARTITION BY product_id ORDER BY id) AS running
  FROM inventory_records
) t
WHERE t.after_qty <> t.running;

-- ⑥ 散客恒现结：customer_id 空 ⇒ settlement=cash
SELECT 'sales' AS src, order_no AS doc_no, settlement::text FROM sales_orders
WHERE customer_id IS NULL AND settlement <> 'cash'
UNION ALL
SELECT 'return', return_no, settlement::text FROM sale_return_orders
WHERE customer_id IS NULL AND settlement <> 'cash';

-- ⑦ 行级公式：amount=round2(qty×price)、tax=round2(amount×rate/100)
SELECT 'sales' AS src, i.id, i.qty, i.unit_price, i.amount, i.tax_amount, i.tax_rate,
       ROUND(i.qty * i.unit_price, 2) AS expect_amount,
       ROUND(i.amount * i.tax_rate / 100, 2) AS expect_tax
FROM sales_order_items i
WHERE i.amount <> ROUND(i.qty * i.unit_price, 2)
   OR i.tax_amount <> ROUND(i.amount * i.tax_rate / 100, 2)
UNION ALL
SELECT 'return', i.id, i.qty, i.unit_price, i.amount, i.tax_amount, i.tax_rate,
       ROUND(i.qty * i.unit_price, 2),
       ROUND(i.amount * i.tax_rate / 100, 2)
FROM sale_return_items i
WHERE i.amount <> ROUND(i.qty * i.unit_price, 2)
   OR i.tax_amount <> ROUND(i.amount * i.tax_rate / 100, 2)
UNION ALL
SELECT 'purchase', i.id, i.qty, i.unit_price, i.amount, 0, 0,
       ROUND(i.qty * i.unit_price, 2), 0
FROM purchase_items i
WHERE i.amount <> ROUND(i.qty * i.unit_price, 2);

-- ⑧ 退货归属：客户与结算须与原单一致
SELECT r.return_no, r.customer_id AS return_customer, o.customer_id AS sale_customer,
       r.settlement::text AS return_settlement, o.settlement::text AS sale_settlement
FROM sale_return_orders r
JOIN sales_orders o ON o.id = r.sales_order_id
WHERE r.customer_id IS DISTINCT FROM o.customer_id
   OR r.settlement <> o.settlement;

-- ⑨ 值域：write_off_amount>=0、期初欠款>0
SELECT 'payment' AS src, id, write_off_amount AS amt FROM payments WHERE write_off_amount < 0
UNION ALL
SELECT 'opening', id, amount FROM opening_debts WHERE amount <= 0;

-- ⑩ 表头金额符号：应收/税额/优惠/退款/进货均非负
SELECT 'sales' AS src, order_no AS doc_no, total_amount AS amt FROM sales_orders WHERE total_amount < 0
UNION ALL
SELECT 'sales_tax', order_no, tax_total FROM sales_orders WHERE tax_total < 0
UNION ALL
SELECT 'sales_discount', order_no, discount_amount FROM sales_orders WHERE discount_amount < 0
UNION ALL
SELECT 'return', return_no, return_amount FROM sale_return_orders WHERE return_amount < 0
UNION ALL
SELECT 'purchase', order_no, total_amount FROM purchase_orders WHERE total_amount < 0;

-- ============================================================================
-- 自动判定：逐式数差异行，任一非 0 即失败（勿删本块，cron/CI 靠它的退出码）
-- ============================================================================
DO $reconcile$
DECLARE
  n int;
  failed text[] := ARRAY[]::text[];
BEGIN
  SELECT count(*) INTO n FROM (SELECT p.code, p.name, i.qty AS book_qty, COALESCE(s.flow_qty, 0) AS flow_qty FROM inventories i JOIN products p ON p.id = i.product_id LEFT JOIN ( SELECT product_id, SUM(change_qty) AS flow_qty FROM inventory_records GROUP BY product_id ) s ON s.product_id = i.product_id WHERE i.qty <> COALESCE(s.flow_qty, 0)) diff;
  IF n <> 0 THEN
    failed := failed || ('① 库存恒等式：inventories.qty = Σ inventory_records.change_qty → ' || n || ' 行差异');
    RAISE WARNING '% % 存在 % 行差异', '①', '库存恒等式：inventories.qty = Σ inventory_records.change_qty', n;
  END IF;
  SELECT count(*) INTO n FROM (SELECT o.order_no, o.status::text AS status, o.total_amount, o.tax_total, o.discount_amount, COALESCE(s.item_tax, 0) AS item_tax, COALESCE(s.item_gross, 0) AS item_gross FROM sales_orders o LEFT JOIN ( SELECT sales_order_id, SUM(tax_amount) AS item_tax, SUM(amount + tax_amount) AS item_gross FROM sales_order_items GROUP BY sales_order_id ) s ON s.sales_order_id = o.id WHERE o.tax_total <> COALESCE(s.item_tax, 0) OR (o.total_amount + o.discount_amount) <> COALESCE(s.item_gross, 0)) diff;
  IF n <> 0 THEN
    failed := failed || ('② 销售价税恒等式：tax_total = Σ行税额 且 total+discount = Σ行(amount+tax) → ' || n || ' 行差异');
    RAISE WARNING '% % 存在 % 行差异', '②', '销售价税恒等式：tax_total = Σ行税额 且 total+discount = Σ行(amount+tax)', n;
  END IF;
  SELECT count(*) INTO n FROM (SELECT o.return_no, o.status::text AS status, o.return_amount, COALESCE(s.item_gross, 0) AS item_gross FROM sale_return_orders o LEFT JOIN ( SELECT return_order_id, SUM(amount + tax_amount) AS item_gross FROM sale_return_items GROUP BY return_order_id ) s ON s.return_order_id = o.id WHERE o.return_amount <> COALESCE(s.item_gross, 0)) diff;
  IF n <> 0 THEN
    failed := failed || ('③ 退货退款恒等式：return_amount = Σ行(amount+tax) → ' || n || ' 行差异');
    RAISE WARNING '% % 存在 % 行差异', '③', '退货退款恒等式：return_amount = Σ行(amount+tax)', n;
  END IF;
  SELECT count(*) INTO n FROM (SELECT o.order_no, o.status::text AS status, o.total_amount, COALESCE(s.item_amount, 0) AS item_amount FROM purchase_orders o LEFT JOIN ( SELECT purchase_id, SUM(amount) AS item_amount FROM purchase_items GROUP BY purchase_id ) s ON s.purchase_id = o.id WHERE o.total_amount <> COALESCE(s.item_amount, 0)) diff;
  IF n <> 0 THEN
    failed := failed || ('④ 进货金额恒等式：total_amount = Σ行 amount → ' || n || ' 行差异');
    RAISE WARNING '% % 存在 % 行差异', '④', '进货金额恒等式：total_amount = Σ行 amount', n;
  END IF;
  SELECT count(*) INTO n FROM (SELECT t.id, t.product_id, t.after_qty, t.running FROM ( SELECT id, product_id, after_qty, SUM(change_qty) OVER (PARTITION BY product_id ORDER BY id) AS running FROM inventory_records ) t WHERE t.after_qty <> t.running) diff;
  IF n <> 0 THEN
    failed := failed || ('⑤ 流水结存链：after_qty = 该商品按 id 的累计 change_qty → ' || n || ' 行差异');
    RAISE WARNING '% % 存在 % 行差异', '⑤', '流水结存链：after_qty = 该商品按 id 的累计 change_qty', n;
  END IF;
  SELECT count(*) INTO n FROM (SELECT 'sales' AS src, order_no AS doc_no, settlement::text FROM sales_orders WHERE customer_id IS NULL AND settlement <> 'cash' UNION ALL SELECT 'return', return_no, settlement::text FROM sale_return_orders WHERE customer_id IS NULL AND settlement <> 'cash') diff;
  IF n <> 0 THEN
    failed := failed || ('⑥ 散客恒现结：customer_id 空 ⇒ settlement=cash → ' || n || ' 行差异');
    RAISE WARNING '% % 存在 % 行差异', '⑥', '散客恒现结：customer_id 空 ⇒ settlement=cash', n;
  END IF;
  SELECT count(*) INTO n FROM (SELECT 'sales' AS src, i.id, i.qty, i.unit_price, i.amount, i.tax_amount, i.tax_rate, ROUND(i.qty * i.unit_price, 2) AS expect_amount, ROUND(i.amount * i.tax_rate / 100, 2) AS expect_tax FROM sales_order_items i WHERE i.amount <> ROUND(i.qty * i.unit_price, 2) OR i.tax_amount <> ROUND(i.amount * i.tax_rate / 100, 2) UNION ALL SELECT 'return', i.id, i.qty, i.unit_price, i.amount, i.tax_amount, i.tax_rate, ROUND(i.qty * i.unit_price, 2), ROUND(i.amount * i.tax_rate / 100, 2) FROM sale_return_items i WHERE i.amount <> ROUND(i.qty * i.unit_price, 2) OR i.tax_amount <> ROUND(i.amount * i.tax_rate / 100, 2) UNION ALL SELECT 'purchase', i.id, i.qty, i.unit_price, i.amount, 0, 0, ROUND(i.qty * i.unit_price, 2), 0 FROM purchase_items i WHERE i.amount <> ROUND(i.qty * i.unit_price, 2)) diff;
  IF n <> 0 THEN
    failed := failed || ('⑦ 行级公式：amount=round2(qty×price)、tax=round2(amount×rate/100) → ' || n || ' 行差异');
    RAISE WARNING '% % 存在 % 行差异', '⑦', '行级公式：amount=round2(qty×price)、tax=round2(amount×rate/100)', n;
  END IF;
  SELECT count(*) INTO n FROM (SELECT r.return_no, r.customer_id AS return_customer, o.customer_id AS sale_customer, r.settlement::text AS return_settlement, o.settlement::text AS sale_settlement FROM sale_return_orders r JOIN sales_orders o ON o.id = r.sales_order_id WHERE r.customer_id IS DISTINCT FROM o.customer_id OR r.settlement <> o.settlement) diff;
  IF n <> 0 THEN
    failed := failed || ('⑧ 退货归属：客户与结算须与原单一致 → ' || n || ' 行差异');
    RAISE WARNING '% % 存在 % 行差异', '⑧', '退货归属：客户与结算须与原单一致', n;
  END IF;
  SELECT count(*) INTO n FROM (SELECT 'payment' AS src, id, write_off_amount AS amt FROM payments WHERE write_off_amount < 0 UNION ALL SELECT 'opening', id, amount FROM opening_debts WHERE amount <= 0) diff;
  IF n <> 0 THEN
    failed := failed || ('⑨ 值域：write_off_amount>=0、期初欠款>0 → ' || n || ' 行差异');
    RAISE WARNING '% % 存在 % 行差异', '⑨', '值域：write_off_amount>=0、期初欠款>0', n;
  END IF;
  SELECT count(*) INTO n FROM (SELECT 'sales' AS src, order_no AS doc_no, total_amount AS amt FROM sales_orders WHERE total_amount < 0 UNION ALL SELECT 'sales_tax', order_no, tax_total FROM sales_orders WHERE tax_total < 0 UNION ALL SELECT 'sales_discount', order_no, discount_amount FROM sales_orders WHERE discount_amount < 0 UNION ALL SELECT 'return', return_no, return_amount FROM sale_return_orders WHERE return_amount < 0 UNION ALL SELECT 'purchase', order_no, total_amount FROM purchase_orders WHERE total_amount < 0) diff;
  IF n <> 0 THEN
    failed := failed || ('⑩ 表头金额符号：应收/税额/优惠/退款/进货均非负 → ' || n || ' 行差异');
    RAISE WARNING '% % 存在 % 行差异', '⑩', '表头金额符号：应收/税额/优惠/退款/进货均非负', n;
  END IF;
  IF array_length(failed, 1) IS NOT NULL THEN
    RAISE EXCEPTION '对账失败（% 个恒等式有差异）：%', array_length(failed, 1), array_to_string(failed, ' | ');
  END IF;
  RAISE NOTICE 'reconcile ok —— 10 个恒等式全部 0 差异';
END $reconcile$;
