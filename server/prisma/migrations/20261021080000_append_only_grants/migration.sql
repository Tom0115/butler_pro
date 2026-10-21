-- 只增表的数据级不可篡改（2026-10-21 审计补口）。
--
-- 兑现 REQUIREMENTS 第 6 节 B4 承诺的「应用层 + 数据库权限双重保证」——原文档这么写，
-- 但实测：butler 账号对 operation_logs / inventory_records 的 DELETE/UPDATE/TRUNCATE
-- 全为 true，且全仓迁移里没有任何 GRANT/REVOKE，双重保证实际只有一层。
--
-- 三个必须理解的前提（实测确认，决定方案形态）：
--   ① butler 是 **superuser** —— superuser 无条件绕过一切 ACL，实测 REVOKE 之后
--      has_table_privilege 仍返回 true。所以"只加 REVOKE"是假动作。
--   ② **表属主同样绕过 ACL** —— 即便把 butler 降为普通角色，只要它仍是两张表的
--      属主，就依然能 DELETE（实测：属主 DELETE 成功、非属主被拒）。
--   ③ 因此唯一有效的形态是：**应用运行时使用"非属主的普通角色"连接**，
--      属主保留给迁移账号。仅降权或仅 REVOKE 都不成立。
--
-- 本迁移创建两个角色（幂等）：
--   butler_app     —— 应用运行时账号：两张只增表仅 SELECT/INSERT，无 UPDATE/DELETE/
--                     TRUNCATE；其余表给全量 DML（业务表需要改）。
--   butler_migrate —— 属主/迁移账号：保留全部权限，供 prisma migrate 与 seed 使用。
-- 并把两张只增表的属主从 butler 转给 butler_migrate —— 这是让 ACL 真正生效的关键一步。
--
-- 密码不在此硬编码：由部署侧通过环境变量注入（见 deployment.md 的初始化命令）。
-- 本迁移只负责"角色存在 + 权限正确"，密码设置走 separate 的一次性运维步骤。

-- ---------------------------------------------------------------------------
-- 1) 角色（幂等创建；密码留空，由部署侧 ALTER ROLE ... PASSWORD 设置）
-- ---------------------------------------------------------------------------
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

-- ---------------------------------------------------------------------------
-- 2) 只增表换属主 → butler_migrate（属主绕过 ACL，必须让应用账号不是属主）
-- ---------------------------------------------------------------------------
ALTER TABLE operation_logs OWNER TO butler_migrate;
ALTER TABLE inventory_records OWNER TO butler_migrate;

-- ---------------------------------------------------------------------------
-- 3) 权限：PUBLIC 一律撤销（PG 默认不给表权限，此处显式化防历史遗留）
-- ---------------------------------------------------------------------------
REVOKE ALL ON TABLE operation_logs FROM PUBLIC;
REVOKE ALL ON TABLE inventory_records FROM PUBLIC;

-- ---------------------------------------------------------------------------
-- 4) 应用账号：只增表仅 SELECT/INSERT；schema 可用；序列可推进（INSERT 需 nextval）
-- ---------------------------------------------------------------------------
GRANT USAGE ON SCHEMA public TO butler_app;

GRANT SELECT, INSERT ON TABLE operation_logs TO butler_app;
GRANT SELECT, INSERT ON TABLE inventory_records TO butler_app;

REVOKE UPDATE, DELETE, TRUNCATE ON TABLE operation_logs FROM butler_app;
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE inventory_records FROM butler_app;

-- 其余业务表需要完整 DML（改单/冲正/作废都靠 UPDATE）
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO butler_app;
-- 上面这条会把只增表的权限又放大——所以必须**在它之后**重新收紧（顺序不可换）
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE operation_logs FROM butler_app;
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE inventory_records FROM butler_app;

-- 序列（bigserial 自增）：INSERT 需要 USAGE
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO butler_app;

-- ---------------------------------------------------------------------------
-- 5) 迁移账号：全量（含 DDL 所需的属主身份）
-- ---------------------------------------------------------------------------
GRANT USAGE, CREATE ON SCHEMA public TO butler_migrate;
GRANT ALL ON ALL TABLES IN SCHEMA public TO butler_migrate;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO butler_migrate;

-- ---------------------------------------------------------------------------
-- 6) 未来新建的表：默认权限（否则下个迁移建的表 butler_app 读不到）
-- ---------------------------------------------------------------------------
ALTER DEFAULT PRIVILEGES FOR ROLE butler_migrate IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO butler_app;
ALTER DEFAULT PRIVILEGES FOR ROLE butler_migrate IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO butler_app;
