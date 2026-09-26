-- ============================================================================
-- 金钱链路对账脚本（只读）：上线前与每次资金域改动后执行，四组差异必须全为 0 行。
-- 用法：psql "$DATABASE_URL" -f server/scripts/money-reconcile.sql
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

-- ② 销售单付款状态（E5 FIFO 重算口径）：
-- 现结流水（settle_order_no）直冲本单；其余收款按 biz_date+id 升序冲抵。
-- 本查询用窗口函数复算每单应然 paid_amount / payment_status，与实然比对。
WITH direct AS (
  SELECT settle_order_no, SUM(amount) AS amt
  FROM payment_records
  WHERE type = 'receipt' AND settle_order_no IS NOT NULL
  GROUP BY settle_order_no
),
general AS (
  SELECT p.id, p.customer_id, p.amount,
         SUM(p.amount) OVER (PARTITION BY p.customer_id ORDER BY p.biz_date, p.id) AS running
  FROM payment_records p
  WHERE p.type = 'receipt' AND p.settle_order_no IS NULL
),
orders AS (
  SELECT o.id, o.order_no, o.customer_id, o.sale_date, o.total_amount, o.paid_amount, o.payment_status,
         COALESCE(d.amt, 0) AS direct_paid
  FROM sales_orders o
  LEFT JOIN direct d ON d.settle_order_no = o.order_no
  -- 散客现结单（customer_id 空）无流水、开单即收清，不在 FIFO 重算范围内，排除
  WHERE o.status = 'completed' AND o.customer_id IS NOT NULL
),
alloc AS (
  SELECT o.*,
         -- 通用池按单据顺序冲抵：本单分到的通用款 = clamp(累计可用 − 之前单据总需求, 0, 本单缺口)
         GREATEST(0, LEAST(
           COALESCE((SELECT MAX(g.running) FROM general g WHERE g.customer_id = o.customer_id), 0)
             - COALESCE(SUM(GREATEST(o.total_amount - o.direct_paid, 0)) OVER (
                 PARTITION BY o.customer_id ORDER BY o.sale_date, o.id ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING),
               0),
           GREATEST(o.total_amount - o.direct_paid, 0)
         )) AS general_paid
  FROM orders o
)
SELECT order_no, total_amount, paid_amount AS actual_paid,
       LEAST(direct_paid + general_paid, total_amount) AS expected_paid,
       payment_status::text AS actual_status
FROM alloc
WHERE paid_amount <> LEAST(direct_paid + general_paid, total_amount)
   OR payment_status::text <> CASE
         WHEN LEAST(direct_paid + general_paid, total_amount) >= total_amount THEN 'paid'
         WHEN LEAST(direct_paid + general_paid, total_amount) > 0 THEN 'partial'
         ELSE 'unpaid' END;

-- ③ 往来余额推导一致性：客户应收 = 期初 + Σ销售(含换出) − Σ退回 − Σ收款（结果仅供人工核对，
-- 恒为 0 差异才算推导式与流水一致；本查询输出每个客户的推导余额与流水净额交叉差）
SELECT c.id, c.name,
       c.opening_balance
         + COALESCE((SELECT SUM(total_amount) FROM sales_orders WHERE customer_id = c.id AND status = 'completed'), 0)
         + COALESCE((SELECT SUM(exchange_amount) FROM sale_return_orders WHERE customer_id = c.id AND status = 'completed'), 0)
         - COALESCE((SELECT SUM(return_amount) FROM sale_return_orders WHERE customer_id = c.id AND status = 'completed'), 0)
         - COALESCE((SELECT SUM(amount) FROM payment_records WHERE customer_id = c.id AND type = 'receipt'), 0)
       AS derived_balance
FROM customers c
ORDER BY c.id;

-- ④ 销售单价税恒等式（2026-09-26 价外税口径，任一状态的单据都必须满足）：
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
