-- 客户外键改 RESTRICT（2026-10-22 审计：删除客户会静默抹掉赊账应收）
--
-- 背景（实测）：sales_orders.customer_id / sale_return_orders.customer_id 原为
-- ON DELETE SET NULL。删除客户后，赊账销售单变成「customer_id NULL + settlement credit」，
-- 而客户余额 = 按 customer_id 聚合的四类流水（fund-aggregates.ts）——这笔应收从**所有**
-- 客户的余额里同时消失，且只有对账⑥（散客恒现结）能在事后发现。
-- 更糟的是触发面被相关性挑过：payments / opening_debts 是 RESTRICT（会拦住删除），
-- 于是能删掉的恰好是「只欠钱、一分钱没还过」的客户。
--
-- 处置：两条外键改 RESTRICT。客户的正确退出方式是停用（历史单据与往来余额保留）。
-- 应用层 precheck（partner.service.referenceReasons）同时补上四类引用，给出 409 文案。
--
-- 前置核对（迁移前手工执行过一次，均为 0 行；此处留档，部署其它库时先跑）：
--   SELECT 'sale' src, order_no no FROM sales_orders WHERE customer_id IS NULL AND settlement <> 'cash'
--   UNION ALL SELECT 'return', return_no FROM sale_return_orders WHERE customer_id IS NULL AND settlement <> 'cash';
-- 若有历史孤儿行（曾被 SET NULL 抹掉），本迁移不会修复它们，需人工按单据回溯客户后回填。

ALTER TABLE "sales_orders" DROP CONSTRAINT "sales_orders_customer_id_fkey";
ALTER TABLE "sales_orders"
  ADD CONSTRAINT "sales_orders_customer_id_fkey"
  FOREIGN KEY ("customer_id") REFERENCES "customers"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "sale_return_orders" DROP CONSTRAINT "sale_return_orders_customer_id_fkey";
ALTER TABLE "sale_return_orders"
  ADD CONSTRAINT "sale_return_orders_customer_id_fkey"
  FOREIGN KEY ("customer_id") REFERENCES "customers"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
