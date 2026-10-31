-- 商品乐观锁版本号（2026-10-31）：productUpdate 带 version CAS，防两名用户并发编辑同一
-- 商品时后保存者静默覆盖前者（与 20261028000015_brand_version、000018_unit_version、
-- 000019_category_version 同构）。商品是本仓最后一条补上版本令牌的可编辑档案写入路径。
-- 存量行统一从 0 起算：编辑表单装载到的就是 0，首次保存即 CAS 命中并自增到 1。
ALTER TABLE "products" ADD COLUMN "version" integer NOT NULL DEFAULT 0;
