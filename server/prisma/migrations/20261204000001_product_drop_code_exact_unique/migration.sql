-- 退役 products_code_key（精确唯一索引）：lower(code) 唯一索引（products_code_lower_key）已完全覆盖精确唯一语义，
-- 双索引是纯冗余（每次写 products 多维护一棵 btree）。code 无 findUnique 依赖，guardDb 按 target.includes('code') 映射不受影响。
DROP INDEX "products_code_key";
