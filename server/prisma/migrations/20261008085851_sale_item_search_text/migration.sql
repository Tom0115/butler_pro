-- AlterTable
ALTER TABLE "sales_order_items" ADD COLUMN "search_text" TEXT;

-- 行级聚合搜索快照（2026-10-08 定稿）：列由应用回填（拼音形态需 JS 计算，见
-- server/scripts/backfill-item-search-text.ts），此处只建检索索引。
-- pg_trgm：contains('%kw%') 走 trigram GIN（实测 100 万行窄词 8ms vs 顺序扫 155ms）。
-- 两个索引：行级（当时形态）+ 商品档案（现在形态，商品列表关键词搜索同样受益——
-- 此前该列无索引）
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE INDEX "sales_order_items_search_text_trgm_idx" ON "sales_order_items" USING gin ("search_text" gin_trgm_ops);
CREATE INDEX "products_search_text_trgm_idx" ON "products" USING gin ("search_text" gin_trgm_ops);
