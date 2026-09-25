-- AlterTable
ALTER TABLE "sale_return_items" ADD COLUMN     "tax_amount" DECIMAL(12,2) NOT NULL DEFAULT 0,
ADD COLUMN     "tax_rate" DECIMAL(5,2) NOT NULL DEFAULT 13;

-- AlterTable
ALTER TABLE "sales_order_items" ADD COLUMN     "tax_amount" DECIMAL(12,2) NOT NULL DEFAULT 0,
ADD COLUMN     "tax_rate" DECIMAL(5,2) NOT NULL DEFAULT 13;

-- 历史行回填：业务一贯裸价（不含税）成交，存量行统一按货物默认 13% 补拆税额，
-- 口径与服务端 taxOf 一致（round2(amount x 13/100)）；PG ROUND numeric 与 decimal.js
-- HALF_UP 同口径（money.md raw SQL 出口纪律）。回填后历史单详情同样可看要票参考
UPDATE "sales_order_items" SET "tax_amount" = ROUND("amount" * 13.0 / 100.0, 2);
UPDATE "sale_return_items" SET "tax_amount" = ROUND("amount" * 13.0 / 100.0, 2);
