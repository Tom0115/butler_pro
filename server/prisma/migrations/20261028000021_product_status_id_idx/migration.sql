-- 商品列表「按状态筛 + ORDER BY id DESC + LIMIT/OFFSET」的复合索引（2026-10-31）。
-- 只有 status 单列索引时（此前无 status 索引），PG 过滤完仍需对结果集排序再截断；
-- (status, id) 让同一状态内的行天然按 id 有序，排序与分页都退化为顺序扫描索引。
-- 只服务无关键词的列表路径（关键词路径按相关性表达式排序，任何 B-tree 都用不上）。
CREATE INDEX "products_status_id_idx" ON "products"("status", "id");
