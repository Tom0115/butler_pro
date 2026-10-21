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
2. **构建并启动**：`docker compose up -d --build`
   - server 容器启动前自动执行 `prisma migrate deploy`（建全量表结构）
3. **设置数据库账号口令**（迁移只建了角色、未设口令，首次必做）：
   ```
   docker compose exec postgres psql -U butler -d butler \
     -c "ALTER ROLE butler_app PASSWORD '$BUTLER_APP_PASSWORD'" \
     -c "ALTER ROLE butler_migrate PASSWORD '$BUTLER_MIGRATE_PASSWORD'"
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
6. **修改 admin 密码**（登录后按引导修改，或登录页改密）。
7. **录入期初数据**：Excel 批量导入商品（含期初库存）；客户期初欠款在资金域录入（opening_debts，见 REQUIREMENTS 3.5）；供应商不建档、无供应商期初。
6. **验证备份 cron 生效**（见下节）：手动触发一次，确认 `backups/` 出现当日文件。

## 二、每日自动备份

- **Linux 宿主机**（cron，每日 02:00，保留 30 天）：
  ```
  0 2 * * * /opt/butler-pro/scripts/backup.sh >> /opt/butler-pro/backups/backup.log 2>&1
  ```
- **Windows 宿主机**（任务计划程序，一次性注册）：
  ```
  schtasks /Create /TN "butler-backup" /SC DAILY /ST 02:00 /TR "pwsh -NoProfile -File D:\my-project\butler-pro\scripts\backup.ps1"
  ```
- 备份产物：`backups/butler-YYYYMMDD-HHMMSS.dump`（**PostgreSQL custom format**，
  用 `pg_restore` 恢复、不能 `gunzip`），超 30 天自动清理。
  备份脚本会校验产物非空且魔数为 `PGDMP`，任一不满足即 `exit 1` 并删除半成品
  （`.partial`），**绝不会打印 "backup ok"**；排查时看 cron 日志即可。

## 三、恢复流程

1. 停写入端：`docker compose stop server nginx`
2. 恢复到库（会整库覆盖目标库，谨慎执行）：
   ```
   docker compose exec -T postgres pg_restore -U butler -d butler --clean --if-exists < backups/butler-YYYYMMDD-HHMMSS.dump
   ```
3. 重启：`docker compose start server nginx`
4. 验证：登录系统 → 仪表盘/进销存汇总数字与最近流水核对一致（对账脚本
   `server/scripts/money-reconcile.sql` 六组差异必须全为 0 行）。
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
