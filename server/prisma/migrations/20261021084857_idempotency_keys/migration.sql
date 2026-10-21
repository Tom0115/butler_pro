-- 请求幂等键（2026-10-21 审计加固）。
-- 防"手抖双击 / 网络重放 / 客户端重试"导致同一笔业务被提交两次。此前只靠前端按钮
-- loading 置灰 + 单号唯一索引兜底——那是体验层的概率性防重，不是契约层保证：
-- 绕过 UI 直接调接口、或响应丢失后客户端重试，都会真的产生两张单。
--
-- 主键 (scope, key)：scope = 端点标识（不同端点同 key 互不干扰），
-- key = 客户端生成的一次性 UUID（同一"提交意图"的重试沿用同一个）。
-- status：pending 执行中 / completed 已完成；执行中收到重复请求应返回冲突而非双写。
-- response：首次执行的响应体（JSON 文本），重复请求原样回放，保证客户端看到同一结果。
-- 本表是**运维态数据**（可重建），允许 DELETE——过期行由定期清理回收（保留 24h）。
-- 注意：search_text 三条 trgm GIN 索引由 raw SQL 迁移手工创建（坑 61），Prisma 视为
-- 漂移生成的 DROP INDEX 已人工剔除，禁止恢复。

-- CreateTable
CREATE TABLE "idempotency_keys" (
    "key" VARCHAR(64) NOT NULL,
    "scope" VARCHAR(100) NOT NULL,
    "response" TEXT,
    "status" VARCHAR(20) NOT NULL DEFAULT 'pending',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "idempotency_keys_pkey" PRIMARY KEY ("scope","key")
);

-- CreateIndex
CREATE INDEX "idempotency_keys_created_at_idx" ON "idempotency_keys"("created_at");

-- 属主转给迁移账号（与 20261021080000 的约定一致：属主 = butler_migrate，
-- 应用账号 butler_app 只拿 DML 权限）
ALTER TABLE "idempotency_keys" OWNER TO butler_migrate;

-- 授权：应用账号需读写本表（它不是只增表，上面的 append-only 约束不覆盖它）
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE idempotency_keys TO butler_app;
