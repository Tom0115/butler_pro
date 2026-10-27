-- 全对象快照：用于验证"迁移重放/拆分/squash 后的库"与可信库逐项一致（坑 61b）。
-- 用法：docker exec -i butler-postgres psql -U butler -d <db> -q -t -A -f - < scripts/db-snapshot.sql > a.txt
--      两侧各导一次再 diff；★ diff=0 前先确认每段行数 > 0，否则可能是"空对空"（坑 61b 教训二）。
-- 11 段：TABLE / COLUMN / INDEX / CONSTRAINT / ENUM / SEQUENCE / EXTENSION / OWNER / TABLE_ACL / SEQ_ACL / DEFAULT_ACL
-- 覆盖：表、列（类型/可空/默认）、索引（含表达式与部分索引的完整定义）、
--       约束（CHECK/PK/UNIQUE/FK 定义全文）、枚举类型、序列、扩展、表属主、表/序列 ACL。
-- 排除：_prisma_migrations（迁移账本，不该进 baseline）。
-- 注意：每段都必须按**全部输出列**排序，否则同一库两次导出顺序都可能不同（diff 假阳性）。

\pset format unaligned
\pset tuples_only on
\pset pager off

SELECT '=== TABLE ===', tablename
FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'
ORDER BY 2;

SELECT '=== COLUMN ===', c.relname, a.attname, format_type(a.atttypid, a.atttypmod),
       a.attnotnull, coalesce(pg_get_expr(d.adbin, d.adrelid), '-')
FROM pg_attribute a
JOIN pg_class c ON c.oid = a.attrelid
JOIN pg_namespace n ON n.oid = c.relnamespace
LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname <> '_prisma_migrations'
  AND a.attnum > 0 AND NOT a.attisdropped
ORDER BY 2, 3;

SELECT '=== INDEX ===', tablename, indexname, indexdef
FROM pg_indexes WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'
ORDER BY 2, 3;

SELECT '=== CONSTRAINT ===', c.relname, con.conname, con.contype,
       pg_get_constraintdef(con.oid)
FROM pg_constraint con
JOIN pg_class c ON c.oid = con.conrelid
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relname <> '_prisma_migrations'
ORDER BY 2, 3;

SELECT '=== ENUM ===', t.typname, e.enumsortorder, e.enumlabel
FROM pg_type t
JOIN pg_enum e ON e.enumtypid = t.oid
JOIN pg_namespace n ON n.oid = t.typnamespace
WHERE n.nspname = 'public'
ORDER BY 2, 3;

SELECT '=== SEQUENCE ===', sequencename, data_type, start_value, increment_by, max_value, cycle
FROM pg_sequences WHERE schemaname = 'public'
ORDER BY 2;

SELECT '=== EXTENSION ===', extname, extversion
FROM pg_extension WHERE extname <> 'plpgsql'
ORDER BY 2;

SELECT '=== OWNER ===', tablename, tableowner
FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'
ORDER BY 2;

SELECT '=== TABLE_ACL ===', c.relname, coalesce(array_to_string(ARRAY(SELECT x::text FROM unnest(c.relacl) x ORDER BY 1), ' | '), '-')
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname <> '_prisma_migrations'
ORDER BY 2;

SELECT '=== SEQ_ACL ===', c.relname, coalesce(array_to_string(ARRAY(SELECT x::text FROM unnest(c.relacl) x ORDER BY 1), ' | '), '-')
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind = 'S'
ORDER BY 2;

SELECT '=== DEFAULT_ACL ===', pg_get_userbyid(defaclrole), defaclobjtype,
       array_to_string(ARRAY(SELECT x::text FROM unnest(defaclacl) x ORDER BY 1), ' | ')
FROM pg_default_acl
ORDER BY 2, 3;
