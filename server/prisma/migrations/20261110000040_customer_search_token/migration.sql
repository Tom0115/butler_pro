-- 客户列表/下拉检索：search_token 承载 名称+联系人 的原词/全拼/首字母（与品牌 search_token 同构）。
ALTER TABLE "customers" ADD COLUMN "search_token" text NOT NULL DEFAULT '';

-- 手写 trgm（Prisma 无 GIN/opclass 语法）：OR 每条分支都要索引才走 BitmapOr（坑 176）。
CREATE INDEX "customers_search_token_trgm_idx" ON "public"."customers" USING gin ("search_token" gin_trgm_ops);
CREATE INDEX "customers_name_trgm_idx" ON "public"."customers" USING gin ("name" gin_trgm_ops);
