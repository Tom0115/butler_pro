-- 商品名归一列（与品牌/单位/客户/分类 name_norm 同口径，仅供搜索排序档精确/前缀匹配；判重仍由 dup_key 负责）。NOT NULL，默认 ''：新品由 toProductData 写入真实归一值；历史/直插脚本行由 db:backfill:product-name-norm 回填为真实值。
ALTER TABLE "products" ADD COLUMN "name_norm" text NOT NULL DEFAULT '';

CREATE INDEX "products_name_norm_idx" ON "public"."products" USING btree ("name_norm");
