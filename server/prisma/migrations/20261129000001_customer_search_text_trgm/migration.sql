-- [#手写 trgm] Prisma 无 GIN / opclass 语法
CREATE INDEX "customers_search_text_trgm_idx" ON "public"."customers" USING GIN ("search_text" gin_trgm_ops);
