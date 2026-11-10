-- 客户量小（不可能超过 100 行），trgm 索引在 ≤100 行时规划器根本不用（必走 Seq Scan），只会增加写入/更新维护成本。
-- 保留 search_token 列（拼音检索靠 contains 顺序扫），仅删除四枚 trgm 索引。
DROP INDEX IF EXISTS "customers_search_token_trgm_idx";
DROP INDEX IF EXISTS "customers_name_trgm_idx";
DROP INDEX IF EXISTS "customers_phone_trgm_idx";
DROP INDEX IF EXISTS "customers_remark_trgm_idx";
