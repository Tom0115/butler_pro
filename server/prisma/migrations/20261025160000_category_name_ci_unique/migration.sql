-- 分类名唯一升级为忽略大小写（2026-10-25）：与品牌/单位同型收口（catalog_name_ci_unique）。
-- 预检（category.service assertSiblingNameAvailable）一直按忽略大小写判定，但 DB 精确部分
-- 唯一索引只拦拼写全同——并发提交大小写变体（PC 与 pc）可同时绕过预检与索引成对入库。
-- 新增 LOWER(name) 函数部分唯一索引补齐最后一道防线（规则 B7）：变体插入触发 23505，
-- guardDb 照常翻译为"同级下已存在同名分类"。原精确部分唯一索引保留，语义被本索引完全
-- 包含。存量若有大小写重档，CREATE 会失败并指认冲突值——人工合并后重跑。
-- 两段式沿用既有精确索引的形态：一级名（LOWER）全局唯一 / 非一级名（LOWER + parent_id）同父唯一。
CREATE UNIQUE INDEX "categories_name_root_lower_key" ON "categories" (LOWER("name")) WHERE "parent_id" IS NULL;
CREATE UNIQUE INDEX "categories_name_parent_lower_key" ON "categories" (LOWER("name"), "parent_id") WHERE "parent_id" IS NOT NULL;
