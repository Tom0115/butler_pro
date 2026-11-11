-- idempotency_keys 由后加的迁移用超级用户直接 CREATE，漏了给应用角色 butler_app 授权（坑 61d）；此处补齐，否则幂等端点生产环境以 butler_app 连接时 permission denied → 500。
-- [#手写 acl] 应用角色读写幂等键表与其序列
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "public"."idempotency_keys" TO "butler_app";
GRANT USAGE, SELECT ON SEQUENCE "public"."idempotency_keys_id_seq" TO "butler_app";
