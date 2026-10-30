-- 分类乐观锁版本号（2026-10-30）：categoryUpdate 带 version CAS，防两名管理员并发编辑
-- 同一分类时后保存者静默覆盖前者的改名（与 20261028000015_brand_version、
-- 20261028000018_unit_version 同构）。存量行统一从 0 起算：编辑弹窗拿到的就是 0，
-- 首次保存即 CAS 命中并自增到 1。
ALTER TABLE "categories" ADD COLUMN "version" integer NOT NULL DEFAULT 0;
