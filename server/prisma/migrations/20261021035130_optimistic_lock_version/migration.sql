-- 乐观锁并发令牌（2026-10-21 审计收口）：四张可编辑单据表各加一列 version。
-- 为什么不用 updated_at 做令牌：它经 formatDateTime 渲染成秒级字符串，同秒两次编辑互相
-- 看不见（真库实测：两次编辑都"成功"，后写覆盖前写）；且时间戳非单调时会误判。
-- version 单调自增，与展示字段解耦，配合单条条件更新（CAS）构成真正的互斥。
-- 注意：search_text 三条 trgm GIN 索引由 raw SQL 迁移手工创建（坑 61），Prisma 视为漂移
-- 生成的 DROP INDEX 已人工剔除，禁止恢复。

-- AlterTable
ALTER TABLE "payments" ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "purchase_orders" ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "sale_return_orders" ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "sales_orders" ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 0;
