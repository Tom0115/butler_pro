-- 销售明细行补进货价快照（2026-11-02）
-- 背景：POS 编辑既有单据时"低于进货价"警示需要行级快照；此前该字段只在
-- SaleHoldItem / 前端选品态里存在，服务端从不产出，打开旧单警示即失效。
-- 取舍：存量行保持 NULL（不回填）——历史单据当时的进货价已不可考，
-- NULL = 不参与警示；有值的行为"行创建时点"的档案进货价（与 list_price 同口径）。
ALTER TABLE "sales_order_items" ADD COLUMN "purchase_price" DECIMAL(12, 2);
