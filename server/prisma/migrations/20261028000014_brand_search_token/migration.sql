-- 方案 A（2026-10-28）：品牌检索信息从 products.search_text 拆出到 search_token。
-- 加列（NOT NULL DEFAULT ''，对存量行即时填默认值，不阻塞）；真实令牌由应用在品牌建/改时写入，
-- 存量品牌的拼音令牌由 backfill-brand-search-token 脚本回填（SQL 无法生成拼音）。
-- 列与默认值均可由 Prisma schema 表达，故无 [#手写] 标记；刻意不为该列建 trgm 索引：
-- 品牌表量级小，品牌解析走顺序扫足够（避免新增手写 trgm 索引需登记 handwritten-sql.md 的负担）。
ALTER TABLE "brands" ADD COLUMN "search_token" text NOT NULL DEFAULT '';
