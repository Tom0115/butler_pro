# butler-pro 数据库备份（9.7）：Windows 宿主机任务计划程序每日 02:00 执行，保留 30 天
# 注册计划任务（管理员 PowerShell，一次性）：
#   schtasks /Create /TN "butler-backup" /SC DAILY /ST 02:00 /TR ^
#     "pwsh -NoProfile -File D:\my-project\butler-pro\scripts\backup.ps1"
#
# 产物格式：PostgreSQL custom format（pg_dump -Fc），必须用 pg_restore 恢复，
# 不是 gzip 文本 —— 故文件名用 .dump（2026-10-21 审计修正，与 backup.sh 同口径）。
param(
    [string]$ProjectDir = "D:\my-project\butler-pro",
    [int]$RetainDays = 30
)
$ErrorActionPreference = "Stop"

$BackupDir = Join-Path $ProjectDir "backups"
New-Item -ItemType Directory -Force -Path $BackupDir | Out-Null
$Stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$Out = Join-Path $BackupDir "butler-$Stamp.dump"
$Tmp = "$Out.partial"

try {
    # pg_dump 在容器内执行，导出自定义压缩格式；先写 .partial 再原子改名
    # 注意：必须用 cmd 重定向拿字节流，PowerShell 的 > 会把二进制流按文本编码写坏
    $compose = Join-Path $ProjectDir "docker-compose.yml"
    cmd /c "docker compose -f `"$compose`" exec -T postgres pg_dump -U butler -d butler -Fc > `"$Tmp`""
    if ($LASTEXITCODE -ne 0) { throw "pg_dump 退出码 $LASTEXITCODE" }

    # 产物校验：非空 + 魔数 PGDMP（custom format 的真实标志）
    $info = Get-Item $Tmp
    if ($info.Length -eq 0) { throw "产物为空" }
    $bytes = [System.IO.File]::ReadAllBytes($Tmp)[0..4]
    $magic = [System.Text.Encoding]::ASCII.GetString($bytes)
    if ($magic -ne 'PGDMP') { throw "魔数不是 PGDMP（实际: $magic）" }

    Move-Item -Force $Tmp $Out

    # 清理 30 天前的备份
    Get-ChildItem $BackupDir -Filter "butler-*.dump" |
        Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-$RetainDays) } |
        Remove-Item -Force

    $sizeMb = [math]::Round($info.Length / 1MB, 1)
    Write-Host "[$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')] backup ok -> $Out ($sizeMb MB)"
}
catch {
    # 失败时清掉半成品，绝不留下"看起来像备份"的残文件
    if (Test-Path $Tmp) { Remove-Item -Force $Tmp -ErrorAction SilentlyContinue }
    Write-Error "[$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')] backup FAILED: $_"
    exit 1
}
