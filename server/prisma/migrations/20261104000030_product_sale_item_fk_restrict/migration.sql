-- 商品域审查（2026-11-04）：销售明细 → 商品外键由 ON DELETE SET NULL 改为 RESTRICT。
-- 原因：可空关系 Prisma 默认 SetNull，删除商品会把已成交销售行的 product_id 抹成 NULL，
-- 该行静默退化成「自定义行」——商品维度报表、退货可退余量、追溯全部失真（同类事故见坑 87 客户外键）。
-- 口径对齐：退货明细 / 进货明细 / 盘点明细 / 库存 / 库存流水对 products 均为 RESTRICT，
-- api.md「外键一律 RESTRICT」+ REQUIREMENTS D2「被引用商品不可删」。
-- 约束只影响未来删除，不改存量行；历史缺流水的脏数据从此也会被 DB 拦住，由应用层预检给出「可停用」文案。

ALTER TABLE "sales_order_items" DROP CONSTRAINT "sales_order_items_product_id_fkey";

ALTER TABLE "sales_order_items"
  ADD CONSTRAINT "sales_order_items_product_id_fkey"
  FOREIGN KEY ("product_id") REFERENCES "products"("id")
  ON UPDATE CASCADE ON DELETE RESTRICT;
