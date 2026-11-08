# butler-pro 部署与运维（M7）

> 部署形态：三容器 `postgres + server + nginx`，对外仅暴露 80；
> 店内局域网用内网 IP + 80 即可；公网部署再加域名 + HTTPS（Let's Encrypt），
> PostgreSQL 端口永不对外暴露。

## 一、首次上线 checklist（按序）

1. **准备配置**：仓库根目录 `cp .env.example .env`，修改：
   - `POSTGRES_PASSWORD`：强口令（建库/superuser）
   - `BUTLER_APP_PASSWORD` / `BUTLER_MIGRATE_PASSWORD`：两个强口令（应用账号 / 迁移账号）
   - `JWT_SECRET`：随机 ≥16 字符（如 `openssl rand -hex 32`）
   - `HTTPS_ENABLED`：内网 HTTP 部署保持 `false`
   - `DB_POOL_MAX`：连接池上限，默认 `10` 通常够用；上调时记住**总连接数 = 本值 × server 实例数**，须低于 PG 的 `max_connections` 减运维预留（默认 100）
2. **构建并启动**：`docker compose up -d --build`
   - server 容器启动时**先用超级用户跑 `prisma migrate deploy`**（建全部表，并创建
     `butler_app` / `butler_migrate` 两个业务角色），再校验业务账号连接、最后启动应用。
   - ⚠️ **全新库首次启动时 server 会停在 unhealthy** 并打印：
     `[FATAL] butler_migrate 无法连接。请在宿主机执行 DEPLOY.md 第 3 步`
     ——这是**正常的**：角色刚由迁移创建、还没有口令。执行第 3 步设完口令后
     `docker compose up -d` 即可（迁移幂等，不会重复建表）。
   - 为什么不能一步到位：创建角色的 SQL 就在迁移里，而迁移本身要连库——
     全新库上这两个角色都还不存在，只能先用超级用户跑一遍。
3. **设置数据库账号口令**（首次必做；上面的 FATAL 就是等你做这一步）：
   ```
   docker compose exec postgres psql -U butler -d butler \
     -c "ALTER ROLE butler_app PASSWORD '$BUTLER_APP_PASSWORD'" \
     -c "ALTER ROLE butler_migrate PASSWORD '$BUTLER_MIGRATE_PASSWORD'"
   docker compose up -d        # 让 server 重启并走完 migrate 校验
   ```
   ⚠️ compose 里 `DATABASE_URL` 已指向 `butler_app`，**跳过这步应用会连不上库**。
4. **验证只增表约束真实生效**（应返回 `permission denied`）：
   ```
   docker compose exec postgres psql -U butler_app -d butler \
     -c "DELETE FROM operation_logs WHERE id=1"
   ```
   若这条**删除成功**，说明应用仍在用 superuser 或属主账号，约束未生效，须回查第 3 步。
5. **系统初始化**（角色/管理员/预置单位，幂等可重复执行）：
   ```
   docker compose exec -e DATABASE_URL="$MIGRATE_DATABASE_URL" server pnpm exec tsx prisma/seed.ts
   ```
   初始管理员 `admin / admin123456`，**首次登录强制改密**。
   - 该命令已在 2026-10-22 实测通过（生产镜像内执行）。原镜像缺 `server/src/generated`
     与 seed 依赖的编译产物，会报 MODULE_NOT_FOUND —— 已修（Dockerfile 补 COPY）。
6. **修改 admin 密码**（登录后按引导修改，或登录页改密）。
7. **录入期初数据**：Excel 批量导入商品（含期初库存）；客户期初欠款在资金域录入（opening_debts，见 REQUIREMENTS 3.5）；供应商不建档、无供应商期初。
8. **验证备份 cron 生效**（见下节）：手动触发一次，确认 `backups/` 出现当日文件。
9. **验证对账 cron 生效**（见下节）：手动触发一次，确认输出 `reconcile ok —— 全部恒等式 0 差异`。

## 二、每日自动任务（备份 + 对账）

两个 cron 都必须配：**备份**防止数据丢失，**对账**发现金额错误。对账只读、不写表，
但它是"金额永远正确"的唯一自动防线——不配等于没有。

- **Linux 宿主机**（cron，备份 02:00 / 对账 02:30，备份保留 30 天）：
  ```
  0 2 * * * /opt/butler-pro/scripts/backup.sh >> /opt/butler-pro/backups/backup.log 2>&1
  30 2 * * * /opt/butler-pro/scripts/money-reconcile.sh >> /opt/butler-pro/backups/reconcile.log 2>&1
  ```
- **Windows 宿主机**（任务计划程序，一次性注册两条）：
  ```
  schtasks /Create /TN "butler-backup" /SC DAILY /ST 02:00 /TR "pwsh -NoProfile -File D:\my-project\butler-pro\scripts\backup.ps1"
  schtasks /Create /TN "butler-reconcile" /SC DAILY /ST 02:30 /TR "pwsh -NoProfile -File D:\my-project\butler-pro\scripts\money-reconcile.ps1"
  ```
- **对账判定**：脚本把 `server/scripts/money-reconcile.sql` 喂给 psql，文件末尾的 DO 块逐式
  数差异行，任一非 0 就 `RAISE EXCEPTION` → psql 非 0 退出 → 脚本 `exit 1`。
  **不要靠 psql 默认退出码**：查询成功即 0 退出，差异行数是"结果"不是"错误"。
- **对账失败怎么办**：`reconcile.log` 里会有 `② 销售价税恒等式 … 存在 N 行差异` 字样，
  按编号到 `money-reconcile.sql` 对应段执行即可列出具体单据 → 按 `docs/conventions/backend.md`
  的口径修数据，再重跑至 0 差异。**告警必须先于用户体验到问题**。
- 对账脚本用 `butler_app`（纯读即可）；恒等式改在 `server/scripts/money-reconcile.ts` 的
  CHECKS，然后 `pnpm reconcile:emit` 重新生成 .sql（`pnpm reconcile:check` 会拦住"只改一边"）。
- 备份产物：`backups/butler-YYYYMMDD-HHMMSS.dump`（**PostgreSQL custom format**，
  用 `pg_restore` 恢复、不能 `gunzip`），超 30 天自动清理。
  备份脚本会校验产物非空且魔数为 `PGDMP`，任一不满足即 `exit 1` 并删除半成品
  （`.partial`），**绝不会打印 "backup ok"**；排查时看 cron 日志即可。
- **备份恢复演练（2026-10-22 新增，必须定期做）**：`pnpm drill:backup`
  - 只验证"产出的文件魔数对"是**不够的**——备份不可恢复等于没有备份，而这种失效
    只会在真正需要它的那天暴露（已太晚）。
  - 该命令做完整闭环：`pg_dump` → 建临时库 → `pg_restore` → **26 张表逐表行数比对**
    + **8 个金额字段合计逐一比对**（防截断/精度丢失）→ 在恢复后的库上跑**对账十式**
    （确认数据不只是"能查"，而是账目仍自洽）→ 删临时库与 dump。
  - 已实测通过；反向验证：把 dump 截一半，`pg_restore` 报错、行数比对也能抓到。
  - **建议每月跑一次**（数据量增长后恢复时间会变长，需提前知道耗时）。
  - 结果全部 ok 才算备份有效；任一 ✗ 立即排查，不要等到出事。

## 二·五、监控与排障（可选，profile 隔离）

**默认不启动**，`docker compose up -d` 行为不变。需要时：

```
docker compose --profile observability up -d
```

| 组件 | 地址（仅本机） | 用途 |
|---|---|---|
| Grafana | http://127.0.0.1:3001 | 看板「Butler 总览」开箱即用（数据源已自动配） |
| Prometheus | http://127.0.0.1:9090 | 原始指标 + 8 条告警规则（状态页 Alerts） |
| Loki | http://127.0.0.1:3100 | 日志查询（Promtail 自动采集容器日志） |

- **看板内容**：服务状态 / 请求速率 / **5xx 错误率** / **DB 连接池排队** / 请求量按状态码 /
  P50·P95·P99 延迟 / 最慢接口 Top10 / 内存堆 / 错误日志流。
- **告警（8 条，`deploy/observability/prometheus/alerts.yml`）**：服务 DOWN、5xx>2%、
  P95>2s、连接池排队、池使用率>90%、内存>1.5G、**进程反复重启**、营业时段零 POST。
  Prometheus 只负责**评估**；没接通知渠道之前请定期看 Grafana 的 Alerts 页。
- **主动通知：编排已就绪（2026-10-24），填凭据即用**。Alertmanager 容器与聚合参数已并入
  `observability` profile（`deploy/observability/alertmanager/alertmanager.yml`，amtool 校验通过；
  Prometheus 侧 `alerting` 段已接）。本地已验证全链路：起临时双容器让 `ButlerServerDown` 自然
  firing → Prometheus 转发 → Alertmanager 路由 `notify-email` → SMTP 真实发送尝试（占位授权码
  被 QQ SMTP 拒 535，即"只差真实凭据"）。未填占位时栈照常运行，只是通知发不出（拨号失败仅记
  日志），与此前"只评估不推送"行为等价。启用三步：
  1. 改 `alertmanager.yml` 两处「必改」占位（SMTP 授权码 + 收件人；企微/钉钉走注释里的转换容器方案）；
  2. `docker compose --profile observability up -d`；
  3. 留意头 1-2 周的调噪——`ButlerNoBusinessTraffic` 与 `ButlerSlowRequests` 初期最易误报，
     不调就会被静音，静音等于没有。
  - 剩余渠道决策（保留 2026-10-23 评估）：
    | 渠道 | 成本 | 前置 |
    |---|---|---|
    | 邮件 SMTP（默认模板） | 0 | 一个邮箱的授权码 → **零转换层，已配好** |
    | 企业微信/钉钉群机器人 | 0 | 建群拿 webhook + 一个格式转换容器（yml 注释里有现成命令） |
    | 只看 Grafana Alerts 页 | 0 | 无（不填占位即此状态） |
  - **硬前提仍是部署机外网能力**：内网无出口时 webhook/SMTP 都不通 → 正确做法是把告警下放到
    **已有的 cron 脚本**（备份/对账失败时写 ALERT 文件或发内网邮件），成本近零且不依赖外网。
  - **两个必须守的点**：① SMTP 授权码/webhook URL 等同密钥，只能手改进部署机的配置文件、
    绝不入库；② 群机器人有频率限制（企业微信约 20 条/分钟），`group_wait`/`group_interval`
    聚合已预配（30s/5m），换渠道时别删。
- **排障动线（requestId 贯穿）**：用户在界面看到「系统繁忙（编号 xxxxxxxx）」→
  Grafana 日志面板查 `{service="server"} |= "xxxxxxxx"` 拿到整条请求的全部日志；
  结构性错误的栈去 `POST /api/metrics/errors`（管理员）看聚合列表与样本栈。
- **公网部署必做**：`/api/metrics` 是 `@Public`，请在 nginx 限制为内网网段
  （`deploy/nginx.conf` 有注释示例）；Grafana/Prometheus/Loki 端口已绑 127.0.0.1，不要改成 0.0.0.0。
- **不接观测栈也能用**：`/api/health`（探活）+ `docker logs`（JSON Lines 可直接 `jq`）
  + 对账十式已足够覆盖"服务活着/账目对"这两件最基本的事。

## 三、恢复流程

1. 停写入端：`docker compose stop server nginx`
2. 恢复到库（会整库覆盖目标库，谨慎执行）：
   ```
   docker compose exec -T postgres pg_restore -U butler -d butler --clean --if-exists < backups/butler-YYYYMMDD-HHMMSS.dump
   ```
3. 重启：`docker compose start server nginx`
4. 验证：登录系统 → 仪表盘/进销存汇总数字与最近流水核对一致（对账十式必须全 0 差异：
   手动跑 `scripts/money-reconcile.sh`，或 `docker compose exec -T postgres psql -U butler_app
   -d butler -v ON_ERROR_STOP=1 -f - < server/scripts/money-reconcile.sql`）。
5. 健康检查：`curl http://<host>/api/health` 应返回 `db:"ok"` 且 HTTP 200；
   若为 503 `db:"down"` 说明数据库未就绪。

## 四、升级发布

```
git pull
docker compose up -d --build     # 重建镜像；server 启动时自动 migrate deploy 增量迁移
```

## 五、网络形态

- **店内局域网**：`HTTP_PORT=80` 直接访问 `http://<内网IP>/`，免域名免证书。
- **公网**：域名 + HTTPS（Let's Encrypt）。建议在 nginx 容器前再挂一层宿主机
  Caddy/nginx 做 443 终止，或改用 certbot 卷挂载；80 端口保留给 ACME 挑战与跳转。
- 数据库端口不对宿主机/外网暴露（compose 未写 ports），仅容器内网互通。

## 六、本地开发

- 开发库：`docker-compose.dev.yml`（`pnpm db:up` / `pnpm db:down`），账号口令与
  `server/.env` 一致，与生产 compose 互不影响。
- 生产与开发共用仓库，`.env`（生产）/ `server/.env`（开发）各自独立，均不进仓库。
