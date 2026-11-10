-- 客户多字段检索的 OR 分支索引：BitmapOr 要求每条 OR 分支各自有索引才成立（坑 176）。
-- 删掉冗余 contact 分支（联系人已进 search_token），保留 search_token/name/phone（picker）与 remark（manage）四条分支，全部配 trgm。
CREATE INDEX "customers_phone_trgm_idx" ON "public"."customers" USING gin ("phone" gin_trgm_ops);
CREATE INDEX "customers_remark_trgm_idx" ON "public"."customers" USING gin ("remark" gin_trgm_ops);
