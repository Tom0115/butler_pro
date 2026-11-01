-- 客户名 / 角色名 / 用户名大小写去重（2026-11-01）：三者都是"人读的名字 / 人敲的标识"，
-- 大小写不承载语义——`ABC公司` 与 `abc公司` 在业务上是同一家客户，两条并存会让赊账按
-- customer_id 聚合时把同一客户拆成两份（客户对账页看起来凭空少了钱）；用户名则表现为
-- "输错大小写登不上"。品牌 / 单位 / 分类 / 商品编码早已是 lower() 唯一，这三个漏了。
-- Prisma 无函数索引语法 → 手写表达式唯一索引（与 brands_name_lower_key、
-- products_code_lower_key 同口径，已登记 docs/conventions/handwritten-sql.md，探针按清单对账）。
-- schema 里的 @unique（customers_name_key 等）保留不动：裸列唯一是 schema 能表达的那条，
-- 删掉 Prisma 反向还会建回来；两条并存时 P2002 都算名称冲突，文案由服务层给出。
-- 建索引前已核实三表无"仅大小写不同"的存量（2026-11-01，lower() 分组无 count>1）。
CREATE UNIQUE INDEX "customers_name_lower_key" ON "customers" (lower(name));
CREATE UNIQUE INDEX "roles_name_lower_key" ON "roles" (lower(name));
CREATE UNIQUE INDEX "users_username_lower_key" ON "users" (lower(username));
