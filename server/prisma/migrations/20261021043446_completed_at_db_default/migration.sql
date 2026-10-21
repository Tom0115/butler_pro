-- completed_at 改由 DB 默认值产生（2026-10-21 审计：消除"完成早于创建"的毫秒倒挂）。
-- PostgreSQL 的 CURRENT_TIMESTAMP 是 transaction_timestamp()，同一事务内恒定，与
-- created_at 的同款默认值逐字节相等；此前由 JS new Date() 赋值，取的是请求到达时刻，
-- 早于 INSERT，实测出现 1~19ms 的 completed_at < created_at。
-- 两态模型下新建单恒 completed，该默认值不会给"未完成单"带来错误语义；存量 NULL 不动。
-- 注意：search_text 三条 trgm GIN 索引由 raw SQL 迁移手工创建（坑 61），Prisma 视为漂移
-- 生成的 DROP INDEX 已人工剔除，禁止恢复。

-- AlterTable
ALTER TABLE "sales_orders" ALTER COLUMN "completed_at" SET DEFAULT CURRENT_TIMESTAMP;
