-- AlterTable
ALTER TABLE "sales_orders" ADD COLUMN     "tax_total" DECIMAL(12,2) NOT NULL DEFAULT 0;

-- 存量税额清零（2026-09-26 价税口径升级）：
-- 2026-09-25 上线时按 13% 虚构回填的税额从未进入应收/收款，客户实付 = Σ不含税金额 − 优惠；
-- 清零后历史单在新口径（total_amount = Σ(金额+税额) − 优惠）下数值不变，
-- 流水/余额/FIFO/已收金额零重算。
UPDATE "sales_order_items" SET "tax_rate" = 0, "tax_amount" = 0;
UPDATE "sale_return_items" SET "tax_rate" = 0, "tax_amount" = 0;
