# 部署约定

- **Docker Compose** 三服务：`postgres`（数据卷持久化）+ `server`（NestJS，`prisma migrate deploy` 后启动）+ `nginx`（托管 client 静态文件，`/api` 反代到 server）；对外仅暴露 80/443
- **镜像已实测可构建（2026-10-22 审计）**：此前 `client/Dockerfile` 在 Vue 迁移提交里被误删（compose 仍引用 → `docker compose build` 直接失败）；server 镜像缺 `tsconfig.base.json` / 缺 `prisma generate` / 缺 `prisma.config.ts` / seed 引用源码树——四处叠加导致**生产镜像从未构建成功过**（本机有生成物所以本地能过）。现全部修复，并跑通 `docker compose up` 三容器健康 + 登录 + 写操作 + seed + 只增表拒绝的全链路
- **首装"角色鸡生蛋"（2026-10-22）**：`butler_app`/`butler_migrate` 由迁移 `20261021080000` 创建，而 `migrate deploy` 又要用它们连库。CMD 故分两步：先用超级用户（`POSTGRES_PASSWORD`）跑一次建角色，再用 `butler_migrate` 校验；后者认证失败时打印"请执行 DEPLOY.md 第 3 步"而非静默崩溃
- **非 root 运行（2026-10-22）**：server 以 `node`(1000)、nginx 以 `nginx`(101, nginx-unprivileged) 运行，容器内无 root 进程。nginx 因此监听 **8080**，compose 映射 80→8080
- **请求级超时（2026-10-22）**：`TimeoutInterceptor` 45s（> Prisma `statement_timeout` 30s，避免把"单条 SQL 慢"误报成"整请求超时"），超时转 `SYSTEM_REQUEST_TIMEOUT` 业务码
- **环境变量**（.env，不进仓库）：`DATABASE_URL`（应用运行时，用 `butler_app`）、`MIGRATE_DATABASE_URL`（仅迁移/备份用 `butler_migrate`）、`JWT_SECRET`、`POSTGRES_PASSWORD`、`PORT`、`HTTPS_ENABLED`（站点是否走 TLS，默认 false）；dev/prod 各一份
- **只增表的数据级不可篡改（2026-10-21 审计加固，兑现 B4 的"双重保证"）**：`operation_logs` / `inventory_records` 除应用层禁改外，**数据库层也禁止** UPDATE/DELETE/TRUNCATE。三个前提必须理解：① `butler` 是 superuser，**superuser 无条件绕过 ACL**（实测 REVOKE 后 `has_table_privilege` 仍 true）；② **表属主同样绕过 ACL**（实测属主 DELETE 成功、非属主被拒）；③ 所以唯一有效形态 = **应用用非属主的普通角色 `butler_app` 连接**，属主保留给迁移账号。迁移 `20261021080000_append_only_grants` 已把两张表属主转给 `butler_migrate` 并授好权限
  - 部署侧必须做：`ALTER ROLE butler_app PASSWORD '<强口令>'` + `ALTER ROLE butler_migrate PASSWORD '<强口令>'`，并把 `DATABASE_URL` 指向 `butler_app`、迁移命令用 `MIGRATE_DATABASE_URL`
  - 验证方式（上线后必做一次）：用 `butler_app` 执行 `DELETE FROM operation_logs WHERE id=1` 应返回 `permission denied`
  - **未切换账号则本约束不生效**（`butler` 是 superuser 且曾为属主）
- **备份**：宿主机 cron 每日 02:00 `pg_dump` 到备份目录，保留 30 天；恢复流程写进部署文档。备份与恢复需用 `butler_migrate`（`butler_app` 无 `pg_dump` 所需的全表权限）
- **每日对账 cron（2026-10-22 补，与备份同形态）**：`scripts/money-reconcile.sh` / `.ps1` 每日 02:30 跑十式恒等式，任一有差异即 `exit 1`（cron 日志可接告警）。**判定不靠 psql 退出码**——查询成功即 0 退出，差异行数是结果不是错误；真正的判定在 `money-reconcile.sql` 末尾的 DO 块（非 0 行就 `RAISE EXCEPTION`）。SQL 由 `server/scripts/money-reconcile.ts` 的 CHECKS 生成（`pnpm reconcile:emit`），`pnpm reconcile:check` 拦住"只改一边"的漂移。用 `butler_app` 纯读即可
- **首次上线 checklist（按序）**：`compose up`（含 PostgreSQL）→ `prisma migrate deploy` → `pnpm probe:tz` + `pnpm probe:lock`（DATABASE_URL 指向生产库：前者断言会话时区与日界分桶、后者断言 version CAS 互斥——换任何 PG 实例必跑，坑 73/74）→ 系统初始化（admin/角色/单位自动创建）→ Excel 导入商品与期初库存 → 修改 admin 密码 → 手动触发一次备份验证 cron 生效
- **会话时区三层防线（2026-10-21 加固，坑 73）**：① compose postgres `command: -c timezone=Etc/UTC`（部署层）；② `PrismaService` 连接参数 `options: '-c timezone=UTC'`（连接层——托管 PG / 恢复演练库 / 手工实例都生效，已实测在服务端默认上海时仍强制 UTC）；③ 启动断言 `SHOW TimeZone` 非 UTC 即**拒绝启动**（静默偏移比启动失败危险得多）。三者同值时幂等，不冲突
- **安全响应头两侧都要配（2026-10-21 审计加固）**：生产前端 HTML/静态资源由 **nginx 直接返回、不经 NestJS**，所以只在 server 侧（helmet）加头等于页面裸奔。分工：NestJS 管 `/api`、nginx 管页面与静态资源，`deploy/nginx.conf` 已配 `X-Content-Type-Options` / `X-Frame-Options` / `Referrer-Policy` / `CSP`。**CSP 与 HSTS 必须按 HTTP/HTTPS 分流**：默认「内网 IP + 80 纯 HTTP」部署下**不得**发 HSTS 或 CSP 的 `upgrade-insecure-requests`（浏览器会把同源子资源升级到 https://，而这台机器没有 TLS → 整站加载失败）。公网 + TLS 时置 `HTTPS_ENABLED=true`，并同步解开 nginx 里的 HSTS 注释与 CSP 末尾的 upgrade 指令——**两侧同时开**，避免半开状态
- **nginx `add_header` 继承陷阱**：`location` 内只要出现任何 `add_header`，就不再继承 server 级的全部 `add_header`。因此每个带 `add_header` 的 location 都必须重复声明安全头，并统一加 `always`（否则 4xx/5xx 不带）。`index.html` 另需 `Cache-Control: no-cache`，否则发版后旧 HTML 引用已删除的 hash 资源 → 白屏
- **健康检查（2026-10-21 审计加固）**：`/api/health` 已真实探 DB（`SELECT 1`），DB 不可达返回 **503**；`docker-compose.yml` 的 server 服务配了指向它的 healthcheck，nginx 以 `condition: service_healthy` 依赖 server——DB 挂掉时容器被标 unhealthy、nginx 不启动/不转发，而不是"页面全部报系统繁忙但无人发现"。仍为 `@Public()`（探活不能被鉴权挡住）
- **日志轮转**：compose 的 server/nginx 均配 `logging.options`（`max-size: 10m` / `max-file: 3`）。默认 json-file 驱动无上限，长期运行会写满磁盘
- **请求体上限**：NestJS `bodyParser` 显式设 2MB（默认 100KB 会让商品导入 480 行以上必然失败）；nginx `client_max_body_size 10m` 放宽在上层，**413 的文案由应用给出**（可操作的"请减少行数"提示），不是 nginx 默认错误页
- **登录限流的存储**：`LoginRateLimiter` + `DbRateLimitStore`——计数落 `login_attempts` 表，**重启不清零、多实例共享**（此前是进程内存，两者都不成立；2026-10-21 改）。`increment` 用单条原子 SQL（`INSERT ... ON CONFLICT DO UPDATE`），不是读-改-写。过期行由每小时 unref 定时器清理。多实例部署无需额外配置（共享同一张表即可）
- **开发库**：根目录 `docker-compose.dev.yml` —— postgres:17 容器（数据卷持久化、PG 会话时区钉死 Etc/UTC——Prisma Date 参数为不带偏移的 UTC 墙钟文本，见坑 73、账号与 server/.env 的 DATABASE_URL 一致），`pnpm db:up` / `pnpm db:down` 管理
- **代码规范落地**：ESLint 9（flat config，typescript-eslint）+ Prettier 配置于根目录，各包 `lint` script 真实生效
- **网络形态**：公网部署 = 域名 + HTTPS（Let's Encrypt 或云商免费证书）；**纯店内局域网使用 = 内网 IP + 80 端口即可**（免域名免证书），但两种形态下 PostgreSQL 端口绝不对外暴露（仅容器内网互通）
- **打印部署（C-Lodop 主 + 浏览器降级）**：打印电脑安装针打驱动 + 自定义纸张"送货单 241×140"，另装 **C-Lodop 打印服务**（本机 127.0.0.1:8000，官网下载安装）——适配层 `client/src/utils/print/`：页面预探测服务（`clodop.ts`，2.5s 超时会话缓存），在场走静默打印（`delivery-note.ts` 代码模板：241×140 单页、mm 坐标、偏移施加为坐标平移；宋体点阵字——针打原生字体快于浏览器栅格化），不在/失败自动降级 **Print.vue 浏览器打印**（`@page` 自定义纸张，原链路原样保留为兜底）；偏移校准两引擎共用同一存储键（一次校准两处生效），C-Lodop 侧另可指定打印机名（localStorage `butler-print-clodop`）。
- **授权与实测状态**：`delivery-note.ts` 顶部 LICENSE 占位空串 = 试用版（打印件带试用标记），购得授权填四段值。**Lodop 路径待真机冒烟**（M7 针打校准时连打 50 行样单验收，与下方针打坑同流程）；降级链路已 GUI 验证。二联压感纸由打印机一次击打两层，软件无需感知联数；采购单导出 PDF/长图；其余单据打印 v1 不做。
- **多行分页（待实施；浏览器降级路径适用；产品规则见 REQUIREMENTS.md 3.3）**：分页在 JS 里按每页行数把明细切块，渲染多个 140mm 定高页块（`break-after: page`、`overflow: hidden`），**不依赖浏览器自动分页**（它不重复单据头、页脚漂移、一行会被切成两半）；尺寸全部用 mm、行高写死 6mm、`table-layout: fixed`、品名单行裁剪不换行（一行只能占一行，否则页面预算即崩）；每页行数与各区块 mm 高度集中声明并注明"总和 = 140"；偏移校准对每个页块统一生效，预览工具栏显示总页数；退换货凭证（PrintReturn.vue）同纸同逻辑，分页抽共用件。
- **针打坑**：连续纸页长由孔距决定，5.5″ 实为 139.7mm 而非 140mm，驱动自定义纸张长度与 `@page`/C-Lodop `SET_PRINT_PAGESIZE` 须用同一实测值——单页看不出的 0.3mm 多页连打会逐页累加（第 10 页偏 3mm），验收必须连打一张 50 行样单看末页页脚是否漂移

