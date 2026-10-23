-- 错误聚合表（2026-10-22 审计：补可观测性）。
--
-- 为什么需要：异常目前只在 docker logs 里，容器重建即丢；没人盯日志时
-- "每天几百次 500" 可以静默持续数月。Sentry 类服务需要外部依赖，v1 不加，
-- 故做**落库聚合**：按错误指纹归并，只累加次数、刷新最后发生时间与样本。
--
-- 为什么是聚合而非逐条事件：
--   ① 表不会无限增长（同 fingerprint 一行）；
--   ② 直接回答运维三问：有哪些错误 / 各多少次 / 最近一次何时。
--
-- fingerprint = sha256(name|首个业务栈帧|route) 前 16 位（见 error-aggregator.ts）：
--   故意**不含行号**——行号随代码改动漂移，会让同一个 bug 裂成多条；
--   "哪个函数在哪抛的"足够定位，细节看 last_sample 里保留的前 12 行栈。
--
-- 本表是可重建的**运维态数据**（非业务事实），不属于只增表铁律范围，
-- 允许 DELETE（清理陈旧条目）。保留策略：由运维按需清理（如 90 天前）。

CREATE TABLE "error_aggregates" (
    "fingerprint"   VARCHAR(32)  NOT NULL,
    "name"          VARCHAR(120) NOT NULL,
    "message"       VARCHAR(500) NOT NULL,
    "route"         VARCHAR(120) NOT NULL,
    "count"         BIGINT       NOT NULL DEFAULT 1,
    "first_seen_at" TIMESTAMPTZ(3) NOT NULL,
    "last_seen_at"  TIMESTAMPTZ(3) NOT NULL,
    "last_sample"   JSONB        NOT NULL,

    CONSTRAINT "error_aggregates_pkey" PRIMARY KEY ("fingerprint")
);

-- 按最后发生时间倒序查（运营面板默认视图）
CREATE INDEX "error_aggregates_last_seen_at_idx" ON "error_aggregates"("last_seen_at" DESC);
-- 按次数倒序查（"最吵的错误"）
CREATE INDEX "error_aggregates_count_idx" ON "error_aggregates"("count" DESC);

-- 属主转迁移账号（与 20261021080000/20261021084618 的约定一致）
ALTER TABLE "error_aggregates" OWNER TO butler_migrate;

-- 应用账号需要完整读写（聚合 upsert + 运营面板读取 + 定期清理）
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE error_aggregates TO butler_app;
