-- 品牌乐观锁版本号（2026-10-28）：brandUpdate 带 version CAS，防两名用户并发改同一品牌丢失更新
ALTER TABLE "brands" ADD COLUMN "version" integer NOT NULL DEFAULT 0;
