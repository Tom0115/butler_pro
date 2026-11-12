-- 商品名归一列（与品牌/单位/客户/分类 name_norm 同口径，仅供搜索排序档精确/前缀匹配；判重仍由 dup_key 负责）。可空：新品由 toProductData 写入，历史行由 db:backfill:product-name-norm 回填，未回填时为 NULL 仅降级到 ELSE 档。
ALTER TABLE "products" ADD COLUMN "name_norm" text;

CREATE INDEX "products_name_norm_idx" ON "public"."products" USING btree ("name_norm");
