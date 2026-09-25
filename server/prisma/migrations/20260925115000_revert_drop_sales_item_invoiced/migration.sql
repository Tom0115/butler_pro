-- Revert of 20260925094943_sales_item_invoiced（随 git revert eedb387 一并回退要票功能）
ALTER TABLE "sales_order_items" DROP COLUMN IF EXISTS "invoiced";
