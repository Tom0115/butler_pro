-- AlterTable
ALTER TABLE "products" ADD COLUMN     "initial_avg_cost" DECIMAL(12,4);

-- 存量回填：建档后未发生过任何入库/调整流水的商品，当前均价即期初成本初值
-- （发生过入库的商品期初成本已被 A3 重算覆盖、无法恢复，保持 NULL 编辑页显示 —）
UPDATE "products" p
SET "initial_avg_cost" = p."avg_cost"
WHERE p."avg_cost" IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM "inventory_records" r
    WHERE r."product_id" = p."id" AND r."biz_type" <> 'init'
  );
