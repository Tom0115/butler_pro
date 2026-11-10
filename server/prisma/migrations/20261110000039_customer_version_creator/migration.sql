-- 客户乐观锁版本号 + 创建人（2026-11-10）：与品牌对齐——编辑/删除/批量启停带 version CAS 防丢失更新；create/ensure 记录 creator_id
ALTER TABLE "customers" ADD COLUMN "version" integer NOT NULL DEFAULT 0;
ALTER TABLE "customers" ADD COLUMN "creator_id" bigint;
CREATE INDEX "customers_creator_id_idx" ON "customers"("creator_id");
