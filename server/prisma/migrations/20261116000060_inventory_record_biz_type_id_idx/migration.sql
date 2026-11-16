-- 库存流水按业务类型筛选 + 按 id 倒序分页的复合索引（2026-11-16）。
-- biz_type 等值过滤后 ORDER BY id DESC 可直接走索引，避免流水增长后的 Seq Scan + Sort。
CREATE INDEX "inventory_records_biz_type_id_idx" ON "public"."inventory_records" USING btree ("biz_type", "id");
