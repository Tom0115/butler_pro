-- 登录失败限流计数落库（2026-10-21 审计加固）。
-- 此前是进程内存 Map：重启清零、多实例不共享——注释承诺的「15 分钟 10 次」在任一
-- 情形下都不成立。落库后重启不清零、多实例共享同一份计数。
--
-- key = 客户端 IP；window_start 为窗口起点；count 为窗口内失败次数。
-- 本表是**可重建的运维态数据**（非业务事实），故允许 DELETE（不属于只增表铁律范围）；
-- 过期行由 LoginRateLimiter 的惰性删除 + 定期清理处理。
-- 注意：search_text 三条 trgm GIN 索引由 raw SQL 迁移手工创建（坑 61），Prisma 视为
-- 漂移生成的 DROP INDEX 已人工剔除，禁止恢复。

-- CreateTable
CREATE TABLE "login_attempts" (
    "key" VARCHAR(64) NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,
    "window_start" TIMESTAMPTZ(3) NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "login_attempts_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE INDEX "login_attempts_updated_at_idx" ON "login_attempts"("updated_at");

-- 属主转给迁移账号（与 20261021080000 的约定一致：属主 = butler_migrate，
-- 应用账号 butler_app 只拿 DML 权限）。不转属主的话，后续运维/备份动作会因
-- 「属主是 superuser 角色 butler」而产生权限错配。
ALTER TABLE "login_attempts" OWNER TO butler_migrate;

-- 授权：应用账号需要读写本表（它不是只增表，上面的 append-only 约束不覆盖它）
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE login_attempts TO butler_app;
