-- ===========================================================================
-- 地基（bootstrap）
-- ===========================================================================
--
-- 域 bootstrap —— 对应 prisma/schema 下的域文件，实体一一对应。
--
-- 表：（本迁移不建表）
-- 枚举：（无）
-- 索引 0 个，CHECK 0 个，外键 0 个
--
-- 任何表之前必须存在：后续域的 GIN 索引要 opclass，表属主要转给这两个角色。
-- ===========================================================================

-- 双角色（幂等）：密码不在此硬编码，由部署侧 ALTER ROLE ... PASSWORD 注入。
-- 顺序：角色必须在任何 CREATE TABLE 之前 —— 后面的属主转移要引用它们。
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'butler_migrate') THEN
    CREATE ROLE butler_migrate LOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'butler_app') THEN
    CREATE ROLE butler_app LOGIN;
  END IF;
END
$$;


-- Name: pg_trgm; Type: EXTENSION; Schema: -; Owner: -
--

CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public;


-- Name: EXTENSION pg_trgm; Type: COMMENT; Schema: -; Owner: -
--

COMMENT ON EXTENSION pg_trgm IS 'text similarity measurement and index searching based on trigrams';
