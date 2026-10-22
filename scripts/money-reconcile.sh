#!/usr/bin/env sh
# butler-pro 金额/数量对账（2026-10-22 审计）：宿主机 cron 每日执行，有差异即非 0 退出。
#
# 为什么做成宿主机脚本而不是容器内定时器：
#  - 对账只需要 postgres 容器（它一直在），不需要 app 容器活着；app 起不来时更该能对账。
#  - 与 backup.sh 同形态：宿主机 cron + docker compose exec，运维只学一套。
#  - 只读 SQL，不写任何表，跑在业务低峰（默认 02:30，避开 02:00 备份）。
#
# 判定方式：**不在本脚本里写 SQL**——直接喂 server/scripts/money-reconcile.sql 给 psql，
# 那个文件末尾的 DO 块会逐式数差异行，任一非 0 就 RAISE EXCEPTION。
# psql 带 -v ON_ERROR_STOP=1 时，SQL 异常即非 0 退出码 → 这里直接透传。
# 这样判定逻辑只有一处（TS 的 CHECKS），不会出现「脚本改了 .sql 没改」的静默漂移。
#
# cron 注册（宿主机，Linux）：
#   30 2 * * * /opt/butler-pro/scripts/money-reconcile.sh >> /opt/butler-pro/backups/reconcile.log 2>&1
# Windows 宿主机见 scripts/money-reconcile.ps1。
#
# 退出码：0 全部一致；1 存在差异或执行失败（cron 记录并可用于告警）。
set -eu

PROJECT_DIR="${PROJECT_DIR:-/opt/butler-pro}"
COMPOSE_FILE="${COMPOSE_FILE:-$PROJECT_DIR/docker-compose.yml}"
SQL_FILE="${SQL_FILE:-$PROJECT_DIR/server/scripts/money-reconcile.sql}"
# 对账是纯读，用最小权限的应用账号即可（butler_app 对业务表有 SELECT）
PG_USER="${PG_USER:-butler_app}"
PG_DB="${PG_DB:-butler}"

if [ ! -f "$SQL_FILE" ]; then
  echo "[$(date '+%Y-%m-%d %H:%M:%S')] reconcile FAILED: 找不到 $SQL_FILE" >&2
  exit 1
fi

if docker compose -f "$COMPOSE_FILE" exec -T postgres \
     psql -U "$PG_USER" -d "$PG_DB" -v ON_ERROR_STOP=1 -f - < "$SQL_FILE"; then
  echo "[$(date '+%Y-%m-%d %H:%M:%S')] reconcile ok —— 全部恒等式 0 差异"
else
  echo "[$(date '+%Y-%m-%d %H:%M:%S')] reconcile FAILED —— 存在恒等式差异，请立即排查（金额正确性告警）" >&2
  exit 1
fi
