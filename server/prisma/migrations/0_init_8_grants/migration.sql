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

ALTER TABLE operation_logs OWNER TO butler_migrate;
ALTER TABLE inventory_records OWNER TO butler_migrate;
ALTER TABLE order_no_counters OWNER TO butler_migrate;
ALTER TABLE product_code_counters OWNER TO butler_migrate;

REVOKE ALL ON TABLE operation_logs FROM PUBLIC;
REVOKE ALL ON TABLE inventory_records FROM PUBLIC;

GRANT USAGE ON SCHEMA public TO butler_app;
GRANT SELECT, INSERT ON TABLE operation_logs TO butler_app;
GRANT SELECT, INSERT ON TABLE inventory_records TO butler_app;
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE operation_logs FROM butler_app;
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE inventory_records FROM butler_app;

GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO butler_app;
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE operation_logs FROM butler_app;
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE inventory_records FROM butler_app;

GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO butler_app;

GRANT USAGE, CREATE ON SCHEMA public TO butler_migrate;
GRANT ALL ON ALL TABLES IN SCHEMA public TO butler_migrate;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO butler_migrate;

ALTER DEFAULT PRIVILEGES FOR ROLE butler_migrate IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO butler_app;
ALTER DEFAULT PRIVILEGES FOR ROLE butler_migrate IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO butler_app;
