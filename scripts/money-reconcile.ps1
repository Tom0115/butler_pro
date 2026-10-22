# butler-pro 金额/数量对账（2026-10-22 审计）：Windows 宿主机任务计划程序每日执行，有差异即非 0 退出。
# 注册（管理员 PowerShell，一次性）：
#   schtasks /Create /TN "butler-reconcile" /SC DAILY /ST 02:30 /TR ^
#     "pwsh -NoProfile -File D:\my-project\butler-pro\scripts\money-reconcile.ps1"
#
# 为什么与 backup.ps1 同形态：对账只需要 postgres 容器（一直在），不需要 app 容器活着；
# app 起不来时更该能对账。只读 SQL，不写任何表。
#
# 判定方式：**本脚本不写 SQL**——把 money-reconcile.sql 喂给 psql，
# 文件末尾的 DO 块逐式数差异行，任一非 0 就 RAISE EXCEPTION，psql 因而非 0 退出。
# 判定逻辑只有一处（TS 的 CHECKS），不会出现「脚本改了 .sql 没改」的静默漂移。
#
# 退出码：0 全部一致；1 存在差异或执行失败（任务计划程序会记录）。
param(
    [string]$ProjectDir = "D:\my-project\butler-pro",
    [string]$PgUser = "butler_app",
    [string]$PgDb = "butler",
    # 默认生产 compose；本地自测可传 docker-compose.dev.yml
    [string]$ComposeFile = "docker-compose.yml"
)
$ErrorActionPreference = "Stop"

$compose = Join-Path $ProjectDir $ComposeFile
$sqlFile = Join-Path $ProjectDir "server\scripts\money-reconcile.sql"

if (-not (Test-Path $sqlFile)) {
    Write-Host "[$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')] reconcile FAILED: 找不到 $sqlFile" -ForegroundColor Red
    exit 1
}

# 用 cmd 做输入重定向：PowerShell 的 < 不支持重定向，管道会给 psql 加 BOM/换行变换。
# 注意 stderr：psql 的 NOTICE 走 stderr，而 $ErrorActionPreference='Stop' 会把原生命令的
# stderr 当成终止错误（实测成功路径也会 exit 1）。故临时降到 Continue，只信 cmd 的退出码。
$cmdArgs = "compose -f `"$compose`" exec -T postgres psql -U $PgUser -d $PgDb -v ON_ERROR_STOP=1 -f - < `"$sqlFile`""
$prevEap = $ErrorActionPreference
$ErrorActionPreference = 'Continue'
$output = cmd /c "docker $cmdArgs" 2>&1
$code = $LASTEXITCODE
$ErrorActionPreference = $prevEap
$output | ForEach-Object { Write-Host $_ }

if ($code -ne 0) {
    Write-Host "[$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')] reconcile FAILED —— 存在恒等式差异，请立即排查（金额正确性告警）" -ForegroundColor Red
    exit 1
}

Write-Host "[$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')] reconcile ok —— 全部恒等式 0 差异"
