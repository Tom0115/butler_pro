-- 分类名归一唯一（A 方案，与品牌/单位/客户对齐）M2：收紧为 NOT NULL + 两个手写部分唯一索引（按父级分域），并删除旧的 exact/lower 四个部分索引。
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "categories" WHERE "name_norm" IS NULL) THEN
    RAISE EXCEPTION 'categories.name_norm 仍有 NULL，请先运行 pnpm --filter @butler/server db:backfill:name-norm';
  END IF;
END $$;

ALTER TABLE "categories" ALTER COLUMN "name_norm" SET NOT NULL;

-- [#手写 partial-index] 同一父级下分类归一后名称唯一（Prisma 无部分索引语法）
CREATE UNIQUE INDEX "categories_name_parent_norm_key" ON "public"."categories" USING btree ("name_norm", "parent_id") WHERE "parent_id" IS NOT NULL;
-- [#手写 partial-index] 一级分类归一后名称唯一（parent_id IS NULL）
CREATE UNIQUE INDEX "categories_name_root_norm_key" ON "public"."categories" USING btree ("name_norm") WHERE "parent_id" IS NULL;

DROP INDEX IF EXISTS "categories_name_parent_key";
DROP INDEX IF EXISTS "categories_name_parent_lower_key";
DROP INDEX IF EXISTS "categories_name_root_key";
DROP INDEX IF EXISTS "categories_name_root_lower_key";
