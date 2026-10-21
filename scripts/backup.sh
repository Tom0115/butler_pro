#!/usr/bin/env sh
# butler-pro 数据库备份（9.7）：宿主机 cron 每日 02:00 执行，保留 30 天
# crontab 示例（宿主机）：
#   0 2 * * * /opt/butler-pro/scripts/backup.sh >> /opt/butler-pro/backups/backup.log 2>&1
# 依赖：宿主机装有 docker（pg_dump 在 postgres 容器内执行，宿主机无需装 psql）
#
# 产物格式：PostgreSQL custom format（pg_dump -Fc），**必须用 pg_restore 恢复**，
# 不是 gzip 文本——因此文件名用 .dump 而非 .sql.gz（2026-10-21 审计修正：旧名误导，
# 有人会去 gunzip 解压，拿到一个"损坏的"文件）。
set -eu

COMPOSE_FILE="${COMPOSE_FILE:-/opt/butler-pro/docker-compose.yml}"
BACKUP_DIR="${BACKUP_DIR:-/opt/butler-pro/backups}"
RETAIN_DAYS=30

mkdir -p "$BACKUP_DIR"
STAMP="$(date +%Y%m%d-%H%M%S)"
OUT="$BACKUP_DIR/butler-$STAMP.dump"
TMP="$OUT.partial"

# 任意退出路径都清掉半成品，绝不留下"看起来像备份"的残文件
cleanup() { rm -f "$TMP"; }
trap cleanup EXIT INT TERM

# pg_dump 在容器内执行，导出自定义压缩格式；先写 .partial 再原子改名
docker compose -f "$COMPOSE_FILE" exec -T postgres \
  pg_dump -U butler -d butler -Fc > "$TMP"

# 产物校验（2026-10-21 审计补）：失败时绝不能打印 "backup ok"
# ① 非空（pg_dump 中途失败可能留下空文件）
# ② 魔数必须是 PGDMP（custom format 的真实标志）
if [ ! -s "$TMP" ]; then
  echo "[$(date '+%Y-%m-%d %H:%M:%S')] backup FAILED: 产物为空" >&2
  exit 1
fi
MAGIC="$(head -c 5 "$TMP" 2>/dev/null || true)"
if [ "$MAGIC" != "PGDMP" ]; then
  echo "[$(date '+%Y-%m-%d %H:%M:%S')] backup FAILED: 魔数不是 PGDMP（实际: $MAGIC）" >&2
  exit 1
fi

# 校验通过才落成正式文件名（同目录内原子 mv）
mv "$TMP" "$OUT"

# 清理 30 天前的备份（只删校验通过的正式产物；.partial 由 trap 负责）
find "$BACKUP_DIR" -name 'butler-*.dump' -mtime +${RETAIN_DAYS} -delete

echo "[$(date '+%Y-%m-%d %H:%M:%S')] backup ok -> $OUT ($(du -h "$OUT" | cut -f1))"
