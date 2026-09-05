#!/usr/bin/env sh
# butler-pro 数据库备份（9.7）：宿主机 cron 每日 02:00 执行，保留 30 天
# crontab 示例（宿主机）：
#   0 2 * * * /opt/butler-pro/scripts/backup.sh >> /opt/butler-pro/backups/backup.log 2>&1
# 依赖：宿主机装有 docker（pg_dump 在 postgres 容器内执行，宿主机无需装 psql）
set -eu

COMPOSE_FILE="${COMPOSE_FILE:-/opt/butler-pro/docker-compose.yml}"
BACKUP_DIR="${BACKUP_DIR:-/opt/butler-pro/backups}"
RETAIN_DAYS=30

mkdir -p "$BACKUP_DIR"
STAMP="$(date +%Y%m%d-%H%M%S)"
OUT="$BACKUP_DIR/butler-$STAMP.sql.gz"

# pg_dump 在容器内执行，导出自定义压缩格式
docker compose -f "$COMPOSE_FILE" exec -T postgres \
  pg_dump -U butler -d butler -Fc > "$OUT"

# 清理 30 天前的备份
find "$BACKUP_DIR" -name 'butler-*.sql.gz' -mtime +${RETAIN_DAYS} -delete

echo "[$(date '+%Y-%m-%d %H:%M:%S')] backup ok -> $OUT ($(du -h "$OUT" | cut -f1))"
