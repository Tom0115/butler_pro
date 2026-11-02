-- 商品唯一性键（2026-11-02）：名称 + 规格 + 品牌 三元组规范化后拼接，唯一索引兜住「同一件货不能有两个档案」。
-- 分两步走：
--   本迁移只加可空列——回填必须用 JS 归一化（stripInvisible / 全角折半角 / 删空白 / 小写），SQL 复刻不出同一语义，
--                    用近似表达式回填会让键与运行时口径分叉，之后所有写入都撞不上、约束形同虚设。
--   回填脚本：pnpm --filter @butler/server db:backfill-dup-key（幂等，只填 dup_key IS NULL 的行）
--   收紧迁移：20261102000028_product_dup_key_unique（SET NOT NULL + 唯一索引）
ALTER TABLE "products" ADD COLUMN "dup_key" TEXT;
