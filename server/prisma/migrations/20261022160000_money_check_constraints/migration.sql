-- 金额/数量/税率的数据库层兜底（2026-10-22 money 审计）
--
-- 现状：所有值域与恒等式只在应用层（money-core 护栏 + zod 契约）保证，DB 零 CHECK。
-- 任何脚本、手写 SQL、未来新代码绕过服务层，坏数据都能直接落库，且对账六式不看值域。
--
-- 本迁移只加"写入侧绝不允许"的硬边界（不重复对账已经覆盖的恒等式）：
--   金额/税额/优惠非负、数量 > 0、税率/折扣率在契约声明的区间内。
--
-- 上线前已在开发库全表预检（2026-10-22）：销售单头/明细、退货明细、进货、收款、期初、
-- 盘点全部 0 行违规，故可安全 VALIDATE。
--
-- 注意：inventories.qty 与 inventory_records.change_qty **允许为负**（C2 负库存是天经地义
-- 的台账状态：实物已出、账未入），所以数量约束只加在"单据明细"而不是库存表。

-- ---------------------------------------------------------------------------
-- 1) 销售单头：应收/税额/优惠非负
-- ---------------------------------------------------------------------------
ALTER TABLE "sales_orders"
  ADD CONSTRAINT "sales_orders_amounts_non_negative"
  CHECK ("total_amount" >= 0 AND "tax_total" >= 0 AND "discount_amount" >= 0);

-- 2) 销售明细：数量 > 0、单价/金额/税额非负、税率与折扣率在契约区间
ALTER TABLE "sales_order_items"
  ADD CONSTRAINT "sales_order_items_qty_positive" CHECK ("qty" > 0),
  ADD CONSTRAINT "sales_order_items_amounts_non_negative"
    CHECK ("unit_price" >= 0 AND "amount" >= 0 AND "tax_amount" >= 0),
  ADD CONSTRAINT "sales_order_items_rates_in_range"
    CHECK ("tax_rate" >= 0 AND "tax_rate" <= 100 AND "discount_rate" >= 0 AND "discount_rate" <= 100);

-- 3) 退货单头 / 明细
ALTER TABLE "sale_return_orders"
  ADD CONSTRAINT "sale_return_orders_amount_non_negative" CHECK ("return_amount" >= 0);
ALTER TABLE "sale_return_items"
  ADD CONSTRAINT "sale_return_items_qty_positive" CHECK ("qty" > 0),
  ADD CONSTRAINT "sale_return_items_amounts_non_negative"
    CHECK ("unit_price" >= 0 AND "amount" >= 0 AND "tax_amount" >= 0),
  ADD CONSTRAINT "sale_return_items_rates_in_range"
    CHECK ("tax_rate" >= 0 AND "tax_rate" <= 100 AND "discount_rate" >= 0 AND "discount_rate" <= 100);

-- 4) 进货单头 / 明细（进货价可为 0——赠品/代购无价，故 >= 0 而非 > 0）
ALTER TABLE "purchase_orders"
  ADD CONSTRAINT "purchase_orders_amount_non_negative" CHECK ("total_amount" >= 0);
ALTER TABLE "purchase_items"
  ADD CONSTRAINT "purchase_items_qty_positive" CHECK ("qty" > 0),
  ADD CONSTRAINT "purchase_items_amounts_non_negative"
    CHECK ("unit_price" >= 0 AND "amount" >= 0);

-- 5) 收款 / 期初欠款：优惠非负；期初欠款金额 > 0（契约同口径，负预收走负收款单）
ALTER TABLE "payments"
  ADD CONSTRAINT "payments_write_off_non_negative" CHECK ("write_off_amount" >= 0);
ALTER TABLE "opening_debts"
  ADD CONSTRAINT "opening_debts_amount_positive" CHECK ("amount" > 0);

-- 6) 盘点：实盘数非负（与 StocktakeSaveActualSchema refine 一致）
ALTER TABLE "stocktaking_items"
  ADD CONSTRAINT "stocktaking_items_actual_qty_non_negative" CHECK ("actual_qty" IS NULL OR "actual_qty" >= 0);

-- ---------------------------------------------------------------------------
-- 7) 单 draft 盘点单：把 check-then-act 升级为 DB 级互斥
--    stocktake.create 先 findFirst 再插入，两个并发请求会双双通过；而两张 draft 各自
--    确认会按各自旧实盘重复调库存（注释里写的"双重调整"就是这个）。部分唯一索引
--    （WHERE status='draft'）让第二次插入直接 P2002，由 guardDb 翻译为 DRAFT_EXISTS。
-- ---------------------------------------------------------------------------
CREATE UNIQUE INDEX "stocktakings_one_draft" ON "stocktakings" ((true)) WHERE status = 'draft';
