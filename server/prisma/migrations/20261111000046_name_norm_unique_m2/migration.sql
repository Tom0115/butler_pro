-- 档案名归一唯一（A 方案）M2：收紧为 NOT NULL + 唯一索引，并删除冗余的 lower(name) 表达式索引。
ALTER TABLE "brands" ALTER COLUMN "name_norm" SET NOT NULL;
ALTER TABLE "units" ALTER COLUMN "name_norm" SET NOT NULL;
ALTER TABLE "customers" ALTER COLUMN "name_norm" SET NOT NULL;

CREATE UNIQUE INDEX "brands_name_norm_key" ON "public"."brands" USING btree ("name_norm");
CREATE UNIQUE INDEX "units_name_norm_key" ON "public"."units" USING btree ("name_norm");
CREATE UNIQUE INDEX "customers_name_norm_key" ON "public"."customers" USING btree ("name_norm");

DROP INDEX IF EXISTS "brands_name_lower_key";
DROP INDEX IF EXISTS "units_name_lower_key";
DROP INDEX IF EXISTS "customers_name_lower_key";
