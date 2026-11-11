-- 档案名归一唯一（A 方案）M1：移除旧的表达式函数与索引，新增可空归一列。
-- 回填脚本 backfill-name-norm.ts 跑完再由 M2 收紧为 NOT NULL + 唯一索引。
DROP INDEX IF EXISTS "brands_name_norm_key";
DROP INDEX IF EXISTS "units_name_norm_key";
DROP INDEX IF EXISTS "customers_name_norm_key";
DROP FUNCTION IF EXISTS "butler_name_norm"(text);

ALTER TABLE "brands" ADD COLUMN "name_norm" text;
ALTER TABLE "units" ADD COLUMN "name_norm" text;
ALTER TABLE "customers" ADD COLUMN "name_norm" text;
