-- 品牌列表 / 录表单下拉的关键字检索：brands.search_token ILIKE '%词%' 需要 trgm GIN。
-- 此前 brands 表只有 brands_name_key / brands_name_lower_key 两枚唯一 btree，`contains` 走全表扫；
-- 商品侧两段式检索有 EXPLAIN 探针守着，品牌侧一直没有，数据上万行后列表搜索会明显变慢。
-- [#手写 trgm] Prisma 无 GIN / opclass 语法，schema 表达不了
CREATE INDEX "brands_search_token_trgm_idx" ON "public"."brands" USING gin ("search_token" gin_trgm_ops);
