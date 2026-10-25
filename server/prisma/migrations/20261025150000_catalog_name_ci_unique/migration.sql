-- 品牌/单位名唯一升级为忽略大小写（2026-10-25）：查重预检（catalog-name.ts）一直按
-- 忽略大小写判定，但 DB 精确唯一索引只拦拼写全同——并发提交大小写变体（kg 与 KG）可
-- 同时绕过预检与索引成对入库。新增 LOWER(name) 函数唯一索引补齐最后一道防线（规则 B7）：
-- 变体插入触发 23505，guardDb 照常翻译为"名称已存在"。原精确唯一索引保留（schema @unique），
-- 语义被本索引完全包含。存量若有大小写重档，CREATE 会失败并指认冲突值——人工合并后重跑。
CREATE UNIQUE INDEX "brands_name_lower_key" ON "brands" (LOWER("name"));
CREATE UNIQUE INDEX "units_name_lower_key" ON "units" (LOWER("name"));
