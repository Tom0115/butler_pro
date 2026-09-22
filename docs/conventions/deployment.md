# 部署约定

> 原 AGENTS 9.7 迁入（2026-09-22 分层拆分）。


- **Docker Compose** 三服务：`postgres`（数据卷持久化）+ `server`（NestJS，`prisma migrate deploy` 后启动）+ `nginx`（托管 client 静态文件，`/api` 反代到 server）；对外仅暴露 80/443
- **环境变量**（.env，不进仓库）：`DATABASE_URL`、`JWT_SECRET`、`PORT`；dev/prod 各一份
- **备份**：宿主机 cron 每日 02:00 `pg_dump` 到备份目录，保留 30 天；恢复流程写进部署文档
- **首次上线 checklist（按序）**：`compose up`（含 PostgreSQL）→ `prisma migrate deploy` → 系统初始化（admin/角色/单位自动创建）→ Excel 导入商品与期初库存 → 修改 admin 密码 → 手动触发一次备份验证 cron 生效
- **开发库**：根目录 `docker-compose.dev.yml` —— postgres:17 容器（数据卷持久化、TZ=Asia/Shanghai、账号与 server/.env 的 DATABASE_URL 一致），`pnpm db:up` / `pnpm db:down` 管理
- **代码规范落地**：ESLint 9（flat config，typescript-eslint）+ Prettier 配置于根目录，各包 `lint` script 真实生效
- **网络形态**：公网部署 = 域名 + HTTPS（Let's Encrypt 或云商免费证书）；**纯店内局域网使用 = 内网 IP + 80 端口即可**（免域名免证书），但两种形态下 PostgreSQL 端口绝不对外暴露（仅容器内网互通）
- **打印部署**：打印电脑安装针打驱动 + 自定义纸张"送货单 241×140"；v1 仅销售单接针式打印机——浏览器打印实现（`@page` 自定义纸张 241mm×140mm、页边距 0），二联压感纸由打印机一次击打两层，软件无需感知联数；支持上下/左右偏移微调校准（设置存本地）；采购单导出 PDF/长图；其余单据打印 v1 不做。**多行分页（2026-09-17 定稿，待实施；产品规则见 REQUIREMENTS.md 3.3）**：分页在 JS 里按每页行数把明细切块，渲染多个 140mm 定高页块（`break-after: page`、`overflow: hidden`），**不依赖浏览器自动分页**（它不重复单据头、页脚漂移、一行会被切成两半）；尺寸全部用 mm、行高写死 6mm、`table-layout: fixed`、品名单行裁剪不换行（一行只能占一行，否则页面预算即崩）；每页行数与各区块 mm 高度集中声明并注明"总和 = 140"；偏移校准对每个页块统一生效，预览工具栏显示总页数；退换货凭证（PrintReturn.vue）同纸同逻辑，分页抽共用件。**针打坑**：连续纸页长由孔距决定，5.5″ 实为 13deployment.mdmm 而非 140mm，驱动自定义纸张长度与 `@page` 须用同一实测值——单页看不出的 0.3mm 多页连打会逐页累加（第 10 页偏 3mm），验收必须连打一张 50 行样单看末页页脚是否漂移

