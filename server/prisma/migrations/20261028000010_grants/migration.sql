-- ===========================================================================
-- 属主与权限（必须在全部建表之后）
-- ===========================================================================
--
-- 兑现 REQUIREMENTS 第 6 节 B4 的「应用层 + 数据库权限双重保证」。三个前提：
--   ① butler 是 superuser —— 无条件绕过一切 ACL，只 REVOKE 是假动作
--   ② 表属主同样绕过 ACL —— 只要应用账号还是属主就仍能 DELETE
--   ③ 故唯一有效形态：应用用「非属主普通角色」butler_app 连接，属主留给 butler_migrate
--
-- **语句顺序不可换**：先 GRANT ALL ON ALL TABLES，再对只增表 REVOKE。
-- 反过来写，后面的 GRANT ALL 会把刚才的 REVOKE 覆盖掉（坑 79）。
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- 三、属主与权限
--
-- 兑现 REQUIREMENTS 第 6 节 B4 的「应用层 + 数据库权限双重保证」。三个前提：
--   ① butler 是 superuser —— 无条件绕过一切 ACL，只 REVOKE 是假动作
--   ② 表属主同样绕过 ACL —— 只要应用账号还是属主就仍能 DELETE
--   ③ 故唯一有效形态：应用用「非属主普通角色」butler_app 连接，属主留给 butler_migrate
-- 只增表（operation_logs / inventory_records）的属主必须转给 butler_migrate。
-- ---------------------------------------------------------------------------
ALTER TABLE operation_logs OWNER TO butler_migrate;
ALTER TABLE inventory_records OWNER TO butler_migrate;
ALTER TABLE login_attempts OWNER TO butler_migrate;
ALTER TABLE idempotency_keys OWNER TO butler_migrate;
ALTER TABLE error_aggregates OWNER TO butler_migrate;
ALTER TABLE order_no_counters OWNER TO butler_migrate;

-- PUBLIC 一律撤销（PG 默认本就不给，此处显式化防历史遗留）
REVOKE ALL ON TABLE operation_logs FROM PUBLIC;
REVOKE ALL ON TABLE inventory_records FROM PUBLIC;

-- 应用账号：schema 可用 + 只增表仅 SELECT/INSERT
GRANT USAGE ON SCHEMA public TO butler_app;
GRANT SELECT, INSERT ON TABLE operation_logs TO butler_app;
GRANT SELECT, INSERT ON TABLE inventory_records TO butler_app;
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE operation_logs FROM butler_app;
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE inventory_records FROM butler_app;

-- 其余业务表需要完整 DML（改单/冲正/作废都靠 UPDATE）
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO butler_app;
-- 上面这条会把只增表的权限又放大 —— 所以必须**在它之后**重新收紧（顺序不可换）
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE operation_logs FROM butler_app;
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE inventory_records FROM butler_app;

-- 序列（bigserial 自增）：INSERT 需要 USAGE
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO butler_app;

-- 迁移账号：全量（含 DDL 所需的属主身份）
GRANT USAGE, CREATE ON SCHEMA public TO butler_migrate;
GRANT ALL ON ALL TABLES IN SCHEMA public TO butler_migrate;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO butler_migrate;

-- 未来新建的表/序列：默认权限（否则下个迁移建的表 butler_app 读不到）
ALTER DEFAULT PRIVILEGES FOR ROLE butler_migrate IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO butler_app;
ALTER DEFAULT PRIVILEGES FOR ROLE butler_migrate IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO butler_app;
