-- 品牌/单位管理列表「按状态筛 + ORDER BY id DESC + LIMIT/OFFSET」的复合索引（2026-11-15）。
-- 与商品 products_status_id_idx 同口径：status 等值过滤后按 id 排序分页可直接走索引。
CREATE INDEX "brands_status_id_idx" ON "public"."brands" USING btree ("status", "id");
CREATE INDEX "units_status_id_idx" ON "public"."units" USING btree ("status", "id");
