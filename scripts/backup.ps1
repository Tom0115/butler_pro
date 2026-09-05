# butler-pro 数据库备份（9.7）：Windows 宿主机任务计划程序每日 02:00 执行，保留 30 天
# 注册计划任务（管理员 PowerShell，一次性）：
#   schtasks /Create /TN "butler-backup" /SC DAILY /ST 02:00 /TR ^
#     "pwsh -NoProfile -File D:\my-project\butler-pro\scripts\backup.ps1"
param(
    [string]$ProjectDir = "D:\my-project\butler-pro",
    [int]$RetainDays = 30
)
$ErrorActionPreference = "Stop"

$BackupDir = Join-Path $ProjectDir "backups"
New-Item -ItemType Directory -Force -Path $BackupDir | Out-Null
$Stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$Out = Join-Path $BackupDir "butler-$Stamp.sql.gz"

# pg_dump 在容器内执行，导出自定义压缩格式
docker compose -f (Join-Path $ProjectDir "docker-compose.yml") exec -T postgres `
  pg_dump -U butler -d butler -Fc > $Out

# 清理 30 天前的备份
Get-ChildItem $BackupDir -Filter "butler-*.sql.gz" |
    Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-$RetainDays) } |
    Remove-Item -Force

Write-Host "backup ok -> $Out"
