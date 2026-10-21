# 部署约定

- **Docker Compose** 三服务：`postgres`（数据卷持久化）+ `server`（NestJS，`prisma migrate deploy` 后启动）+ `nginx`（托管 client 静态文件，`/api` 反代到 server）；对外仅暴露 80/443
- **环境变量**（.env，不进仓库）：`DATABASE_URL`、`JWT_SECRET`、`PORT`；dev/prod 各一份
- **备份**：宿主机 cron 每日 02:00 `pg_dump` 到备份目录，保留 30 天；恢复流程写进部署文档
- **首次上线 checklist（按序）**：`compose up`（含 PostgreSQL）→ `prisma migrate deploy` → `pnpm probe:tz` + `pnpm probe:lock`（DATABASE_URL 指向生产库：前者断言会话时区与日界分桶、后者断言 version CAS 互斥——换任何 PG 实例必跑，坑 73/74）→ 系统初始化（admin/角色/单位自动创建）→ Excel 导入商品与期初库存 → 修改 admin 密码 → 手动触发一次备份验证 cron 生效
- **会话时区三层防线（2026-10-21 加固，坑 73）**：① compose postgres `command: -c timezone=Etc/UTC`（部署层）；② `PrismaService` 连接参数 `options: '-c timezone=UTC'`（连接层——托管 PG / 恢复演练库 / 手工实例都生效，已实测在服务端默认上海时仍强制 UTC）；③ 启动断言 `SHOW TimeZone` 非 UTC 即**拒绝启动**（静默偏移比启动失败危险得多）。三者同值时幂等，不冲突
- **开发库**：根目录 `docker-compose.dev.yml` —— postgres:17 容器（数据卷持久化、PG 会话时区钉死 Etc/UTC——Prisma Date 参数为不带偏移的 UTC 墙钟文本，见坑 73、账号与 server/.env 的 DATABASE_URL 一致），`pnpm db:up` / `pnpm db:down` 管理
- **代码规范落地**：ESLint 9（flat config，typescript-eslint）+ Prettier 配置于根目录，各包 `lint` script 真实生效
- **网络形态**：公网部署 = 域名 + HTTPS（Let's Encrypt 或云商免费证书）；**纯店内局域网使用 = 内网 IP + 80 端口即可**（免域名免证书），但两种形态下 PostgreSQL 端口绝不对外暴露（仅容器内网互通）
- **打印部署（C-Lodop 主 + 浏览器降级）**：打印电脑安装针打驱动 + 自定义纸张"送货单 241×140"，另装 **C-Lodop 打印服务**（本机 127.0.0.1:8000，官网下载安装）——适配层 `client/src/utils/print/`：页面预探测服务（`clodop.ts`，2.5s 超时会话缓存），在场走静默打印（`delivery-note.ts` 代码模板：241×140 单页、mm 坐标、偏移施加为坐标平移；宋体点阵字——针打原生字体快于浏览器栅格化），不在/失败自动降级 **Print.vue 浏览器打印**（`@page` 自定义纸张，原链路原样保留为兜底）；偏移校准两引擎共用同一存储键（一次校准两处生效），C-Lodop 侧另可指定打印机名（localStorage `butler-print-clodop`）。
- **授权与实测状态**：`delivery-note.ts` 顶部 LICENSE 占位空串 = 试用版（打印件带试用标记），购得授权填四段值。**Lodop 路径待真机冒烟**（M7 针打校准时连打 50 行样单验收，与下方针打坑同流程）；降级链路已 GUI 验证。二联压感纸由打印机一次击打两层，软件无需感知联数；采购单导出 PDF/长图；其余单据打印 v1 不做。
- **多行分页（待实施；浏览器降级路径适用；产品规则见 REQUIREMENTS.md 3.3）**：分页在 JS 里按每页行数把明细切块，渲染多个 140mm 定高页块（`break-after: page`、`overflow: hidden`），**不依赖浏览器自动分页**（它不重复单据头、页脚漂移、一行会被切成两半）；尺寸全部用 mm、行高写死 6mm、`table-layout: fixed`、品名单行裁剪不换行（一行只能占一行，否则页面预算即崩）；每页行数与各区块 mm 高度集中声明并注明"总和 = 140"；偏移校准对每个页块统一生效，预览工具栏显示总页数；退换货凭证（PrintReturn.vue）同纸同逻辑，分页抽共用件。
- **针打坑**：连续纸页长由孔距决定，5.5″ 实为 139.7mm 而非 140mm，驱动自定义纸张长度与 `@page`/C-Lodop `SET_PRINT_PAGESIZE` 须用同一实测值——单页看不出的 0.3mm 多页连打会逐页累加（第 10 页偏 3mm），验收必须连打一张 50 行样单看末页页脚是否漂移

