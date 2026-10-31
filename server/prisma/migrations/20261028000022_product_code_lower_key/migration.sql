-- 商品编码大小写去重（2026-10-31）：编码是人填的标签（型号/货号/条码），大小写变体不是
-- 不同商品——此前 PROBE-CASE-1 与 probe-case-1 能同时建档，检索里两条外观完全相同。
-- Prisma 无函数索引语法 → 手写表达式唯一索引（与 brands_name_lower_key 同口径，已登记
-- docs/conventions/handwritten-sql.md，探针按清单双向对账）。
-- schema 里的 @unique（products_code_key）保留不动：裸列唯一是 schema 能表达的那条，
-- 删掉会让 Prisma 反向又建回来；两条并存时 P2002 都属编码冲突，文案不变。
CREATE UNIQUE INDEX "products_code_lower_key" ON "products" (lower(code));
