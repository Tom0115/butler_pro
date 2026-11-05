-- 品牌关键字检索的 OR 兜底分支：`name ILIKE '%词%'`（旧行 token 为空时的回退）也必须有索引。
-- 实测：OR 里只要有一条分支无索引，整条查询就没法走 BitmapOr——即使 search_token 有 trgm GIN，
-- 规划器也只能退化成 Seq Scan 或 brands_pkey + Filter（万级行时就是全表扫）。
-- [#手写 trgm] Prisma 无 GIN / opclass 语法，schema 表达不了
CREATE INDEX "brands_name_trgm_idx" ON "public"."brands" USING gin ("name" gin_trgm_ops);
