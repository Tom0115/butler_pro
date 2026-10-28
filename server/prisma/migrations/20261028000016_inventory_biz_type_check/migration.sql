-- [#手写 check] inventory_records.biz_type 受控枚举值集（Prisma schema 无 CHECK 语法，只能手写）
-- 历史兜底值 'reverse' 保留在集合内（存量数据），但新代码不应再写入（见 biz-types.ts 注释）
ALTER TABLE "inventory_records"
  ADD CONSTRAINT "inventory_records_biz_type_check"
  CHECK ("biz_type" IN ('init', 'purchase_in', 'sale_out', 'sale_return', 'stocktake', 'adjust', 'reverse_sale', 'reverse_purchase', 'reverse_return', 'reverse'));
