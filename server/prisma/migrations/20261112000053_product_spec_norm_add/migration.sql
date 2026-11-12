-- 商品规格归一列（compact 归一：保 a-z0-9+汉字、去空格/连字符/斜杠等分隔、折全角、小写），仅供搜索排序档“规格精确/前缀”匹配；判重仍由 dup_key 负责。NOT NULL 默认 ''：新品由 toProductData 写入，历史行由 db:backfill:product-spec-norm 回填。
ALTER TABLE "products" ADD COLUMN "spec_norm" text NOT NULL DEFAULT '';

CREATE INDEX "products_spec_norm_idx" ON "public"."products" USING btree ("spec_norm");
