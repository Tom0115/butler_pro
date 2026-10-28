-- [#手写 check] 收敛 inventory_records.biz_type 受控枚举：移除历史兜底值 'reverse'
-- （2026-10-28；dev 库无存量裸 reverse 行，新代码早已只写 reverse_sale/purchase/return 三个叶子值）
-- 迁移不包事务：先删后建，均针对已存在约束，用 IF EXISTS 保证可重复执行不炸。
ALTER TABLE "inventory_records" DROP CONSTRAINT IF EXISTS "inventory_records_biz_type_check";
ALTER TABLE "inventory_records"
  ADD CONSTRAINT "inventory_records_biz_type_check"
  CHECK ("biz_type" IN ('init', 'purchase_in', 'sale_out', 'sale_return', 'stocktake', 'adjust', 'reverse_sale', 'reverse_purchase', 'reverse_return'));
