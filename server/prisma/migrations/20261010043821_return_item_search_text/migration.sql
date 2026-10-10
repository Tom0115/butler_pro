-- AlterTable
ALTER TABLE "sale_return_items" ADD COLUMN "search_text" TEXT;

-- 行级聚合搜索快照（2026-10-10 对齐销售明细）：列由应用回填（拼音形态需 JS 计算，
-- 见 server/scripts/backfill-return-item-search-text.ts），此处只建检索索引。
-- pg_trgm：contains('%kw%') 走 trigram GIN（销售侧实测 100 万行窄词 8ms vs 顺序扫 155ms）
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE INDEX "sale_return_items_search_text_trgm_idx" ON "sale_return_items" USING gin ("search_text" gin_trgm_ops);
