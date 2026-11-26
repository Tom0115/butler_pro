-- 检索词袋列统一：brands/customers 的 search_token 改名 search_text，去 DB default（语义源在写入器）
-- RENAME 属 Prisma diff 表达不了的手写 SQL（diff 会生成 DROP+ADD 丢数据），已登记 database.md 手写 SQL 登记册
ALTER TABLE "brands" RENAME COLUMN "search_token" TO "search_text";

ALTER TABLE "customers" RENAME COLUMN "search_token" TO "search_text";

ALTER INDEX "brands_search_token_trgm_idx" RENAME TO "brands_search_text_trgm_idx";

ALTER TABLE "brands" ALTER COLUMN "search_text" DROP DEFAULT;

ALTER TABLE "customers" ALTER COLUMN "search_text" DROP DEFAULT;
