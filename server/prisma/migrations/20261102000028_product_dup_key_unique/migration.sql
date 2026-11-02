-- 收紧 dup_key：NOT NULL + 唯一索引（2026-11-02）。
-- 前置：必须先跑 pnpm --filter @butler/server db:backfill:product-dup-key，否则存量行 dup_key 为空、SET NOT NULL 会失败。
-- 语义：同一个「名称 + 规格 + 品牌」只能有一条商品档案，停用商品同样占名（重建同名请先启用旧的）。
-- 索引名 products_dup_key_key 必须与 schema.prisma 的 @unique 命名一致，否则 migrate diff 会当成漂移（坑 61 / 98）。
-- 升级已有库时必须先跑回填脚本，否则这里 SET NOT NULL 会失败（且错误只有一句 null value，看不出该干什么）
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "products" WHERE "dup_key" IS NULL) THEN
    RAISE EXCEPTION 'products.dup_key 仍有 NULL：请先执行 pnpm --filter @butler/server db:backfill:product-dup-key，再重跑本迁移';
  END IF;
END $$;

ALTER TABLE "products" ALTER COLUMN "dup_key" SET NOT NULL;
CREATE UNIQUE INDEX "products_dup_key_key" ON "products"("dup_key");
