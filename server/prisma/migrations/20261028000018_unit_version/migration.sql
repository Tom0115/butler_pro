-- 单位乐观锁版本号（2026-10-29）：unitUpdate/行内启停带 version CAS，删除带可选 version，
-- 防两名用户并发改同一单位丢失更新（与 20261028000015_brand_version 同构）
ALTER TABLE "units" ADD COLUMN "version" integer NOT NULL DEFAULT 0;
