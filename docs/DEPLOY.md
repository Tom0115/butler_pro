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
   - `DB_POOL_MAX`：连接池上限，默认 `10` 通常够用；上调时记住**总连接数 = 本值 × server 实例数**，须低于 PG 的 `max_connections` 减运维预留（默认 100）
   - `DB_CONNECT_TIMEOUT_MS`：取数据库连接的排队超时，默认 `2000` 通常够用；池被长事务占满时到点即失败并回 `SYSTEM_UNAVAILABLE`
2. **构建并启动**：`docker compose up -d --build`
   - server 容器启动时**先用超级用户跑 `prisma migrate deploy`**（建全部表，并创建
     `butler_app` / `butler_migrate` 两个业务角色），再校验业务账号连接、最后启动应用。
   - ⚠️ **全新库首次启动时 server 会停在 unhealthy** 并打印：
     `[FATAL] butler_migrate 无法连接。请在宿主机执行 DEPLOY.md 第 3 步`
     ——这是**正常的**：角色刚由迁移创建、还没有口令。执行第 3 步设完口令后
     `docker compose up -d` 即可（迁移幂等，不会重复建表）。
   - 为什么不能一步到位：创建角色的 SQL 就在迁移里，而迁移本身要连库——
     全新库上这两个角色都还不存在，只能先用超级用户跑一遍。
3. **设置数据库账号口令**（首次必做；上面的 FATAL 就是等你做这一步）：
   ```
   docker compose exec postgres psql -U butler -d butler \
     -c "ALTER ROLE butler_app PASSWORD '$BUTLER_APP_PASSWORD'" \
     -c "ALTER ROLE butler_migrate PASSWORD '$BUTLER_MIGRATE_PASSWORD'"
   docker compose up -d        # 让 server 重启并走完 migrate 校验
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
   - 该命令已在 2026-10-22 实测通过（生产镜像内执行）。原镜像缺 `server/src/generated`
     与 seed 依赖的编译产物，会报 MODULE_NOT_FOUND —— 已修（Dockerfile 补 COPY）。
6. **修改 admin 密码**（登录后按引导修改，或登录页改密）。
7. **录入期初数据**：Excel 批量导入商品（含期初库存）；供应商不建档、无供应商期初。
8. **验证备份 cron 生效**（见下节）：手动触发一次，确认 `backups/` 出现当日文件。
9. **验证对账 cron 生效**（见下节）：手动触发一次，确认输出 `reconcile ok —— 全部恒等式 0 差异`。

## 二、每日自动任务（备份 + 对账）

两个 cron 都必须配：**备份**防止数据丢失，**对账**发现金额错误。对账只读、不写表，
但它是"金额永远正确"的唯一自动防线——不配等于没有。

- **Linux 宿主机**（cron，备份 02:00 / 对账 02:30，备份保留 30 天）：
  ```
  0 2 * * * /opt/butler-pro/scripts/backup.sh >> /opt/butler-pro/backups/backup.log 2>&1
  30 2 * * * /opt/butler-pro/scripts/money-reconcile.sh >> /opt/butler-pro/backups/reconcile.log 2>&1
  ```
- **Windows 宿主机**（任务计划程序，一次性注册两条）：
  ```
  schtasks /Create /TN "butler-backup" /SC DAILY /ST 02:00 /TR "pwsh -NoProfile -File D:\my-project\butler-pro\scripts\backup.ps1"
  schtasks /Create /TN "butler-reconcile" /SC DAILY /ST 02:30 /TR "pwsh -NoProfile -File D:\my-project\butler-pro\scripts\money-reconcile.ps1"
  ```
- **对账判定**：脚本把 `server/scripts/money-reconcile.sql` 喂给 psql，文件末尾的 DO 块逐式
  数差异行，任一非 0 就 `RAISE EXCEPTION` → psql 非 0 退出 → 脚本 `exit 1`。
  **不要靠 psql 默认退出码**：查询成功即 0 退出，差异行数是"结果"不是"错误"。
- **对账失败怎么办**：`reconcile.log` 里会有 `② 销售价税恒等式 … 存在 N 行差异` 字样，
  按编号到 `money-reconcile.sql` 对应段执行即可列出具体单据 → 按 `docs/conventions/backend.md`
  的口径修数据，再重跑至 0 差异。**告警必须先于用户体验到问题**。
- 对账脚本用 `butler_app`（纯读即可）；恒等式改在 `server/scripts/money-reconcile.ts` 的
  CHECKS，然后 `pnpm reconcile:emit` 重新生成 .sql（`pnpm reconcile:check` 会拦住"只改一边"）。
- 备份产物：`backups/butler-YYYYMMDD-HHMMSS.dump`（**PostgreSQL custom format**，
  用 `pg_restore` 恢复、不能 `gunzip`），超 30 天自动清理。
  备份脚本会校验产物非空且魔数为 `PGDMP`，任一不满足即 `exit 1` 并删除半成品
  （`.partial`），**绝不会打印 "backup ok"**；排查时看 cron 日志即可。
- **备份恢复演练（2026-10-22 新增，必须定期做）**：`pnpm drill:backup`
  - 只验证"产出的文件魔数对"是**不够的**——备份不可恢复等于没有备份，而这种失效
    只会在真正需要它的那天暴露（已太晚）。
  - 该命令做完整闭环：`pg_dump` → 建临时库 → `pg_restore` → **26 张表逐表行数比对**
    + **8 个金额字段合计逐一比对**（防截断/精度丢失）→ 在恢复后的库上跑**对账八式**
    （确认数据不只是"能查"，而是账目仍自洽）→ 删临时库与 dump。
  - 已实测通过；反向验证：把 dump 截一半，`pg_restore` 报错、行数比对也能抓到。
  - **建议每月跑一次**（数据量增长后恢复时间会变长，需提前知道耗时）。
  - 结果全部 ok 才算备份有效；任一 ✗ 立即排查，不要等到出事。

## 三、恢复流程

1. 停写入端：`docker compose stop server nginx`
2. 恢复到库（会整库覆盖目标库，谨慎执行）：
   ```
   docker compose exec -T postgres pg_restore -U butler -d butler --clean --if-exists < backups/butler-YYYYMMDD-HHMMSS.dump
   ```
3. 重启：`docker compose start server nginx`
4. 验证：登录系统 → 仪表盘/进销存汇总数字与最近流水核对一致（对账八式必须全 0 差异：
   手动跑 `scripts/money-reconcile.sh`，或 `docker compose exec -T postgres psql -U butler_app
   -d butler -v ON_ERROR_STOP=1 -f - < server/scripts/money-reconcile.sql`）。
5. 健康检查：`curl http://<host>/api/health` 应返回 `db:"ok"` 且 HTTP 200；
   若为 503 `db:"down"` 说明数据库未就绪。

## 四、升级发布

```
git pull
docker compose up -d --build     # 重建镜像；server 启动时自动 migrate deploy 增量迁移
```

> 若本次升级包含 `20261111000047/48`（分类 name_norm 唯一索引），**既有库不能直接 `docker compose up -d --build`**（48 的哨兵会因存量行 name_norm 为空中断启动）——按第七节「分类归一化唯一索引升级预扫」两步走。

## 五、网络形态

- **店内局域网**：`HTTP_PORT=80` 直接访问 `http://<内网IP>/`，免域名免证书。
- **公网**：域名 + HTTPS（Let's Encrypt）。建议在 nginx 容器前再挂一层宿主机
  Caddy/nginx 做 443 终止，或改用 certbot 卷挂载；80 端口保留给 ACME 挑战与跳转。
- 数据库端口不对宿主机/外网暴露（compose 未写 ports），仅容器内网互通。

## 六、本地开发

- 开发库：`docker-compose.dev.yml`（`pnpm db:up` / `pnpm db:down`），账号口令与
  `server/.env` 一致，与生产 compose 互不影响。
- 生产与开发共用仓库，`.env`（生产）/ `server/.env`（开发）各自独立，均不进仓库。

## 七、部署约定与工程红线（原 docs/conventions/deployment.md）

- **Docker Compose** 三服务：`postgres`（数据卷持久化）+ `server`（NestJS，`prisma migrate deploy` 后启动）+ `nginx`（托管 client 静态文件，`/api` 反代到 server）；对外仅暴露 80/443
- **镜像已实测可构建（2026-10-22 审计）**：此前 `client/Dockerfile` 在 Vue 迁移提交里被误删（compose 仍引用 → `docker compose build` 直接失败）；server 镜像缺 `tsconfig.base.json` / 缺 `prisma generate` / 缺 `prisma.config.ts` / seed 引用源码树——四处叠加导致**生产镜像从未构建成功过**（本机有生成物所以本地能过）。现全部修复，并跑通 `docker compose up` 三容器健康 + 登录 + 写操作 + seed + 只增表拒绝的全链路
- **首装"角色鸡生蛋"（2026-10-22）**：`butler_app`/`butler_migrate` 由迁移 `20261021080000` 创建，而 `migrate deploy` 又要用它们连库。CMD 故分两步：先用超级用户（`POSTGRES_PASSWORD`）跑一次建角色，再用 `butler_migrate` 校验；后者认证失败时打印"请执行 DEPLOY.md 第 3 步"而非静默崩溃
- **非 root 运行（2026-10-22）**：server 以 `node`(1000)、nginx 以 `nginx`(101, nginx-unprivileged) 运行，容器内无 root 进程。nginx 因此监听 **8080**，compose 映射 80→8080
- **超时护栏（2026-11-21 起请求级预算体系下线）**：连接级 `statement_timeout=30s` 刹住失控 SQL（57014 → `SYSTEM_REQUEST_TIMEOUT` 业务码）；业务事务统一 `withBusinessTx` 默认 31s/2s（> 30s，保证 57014 先于 P2028 触发）
- **结构化日志**：`logger` 输出 **JSON Lines**（`{ts,level,msg,rid,ctx,err}`），rid 经 AsyncLocalStorage 贯穿全链路。能用 `docker logs` + `jq` 按字段查（`| jq 'select(.level=="error")'`、按 rid 捞一条请求的全部日志），而不是正则抠文本。调用方式不变（第三参数放 ctx）
- **可观测性栈已下线（方案5）**：Prometheus / Grafana / Loki / Promtail / Alertmanager 与 `/api/metrics` 端点均已移除（原 `deploy/observability/`、`error_aggregates` 表已删除——迁移 20261108000033_drop_error_aggregates）；残余的进程内计数器 `common/metrics`（含各处 inc 调用点）与只为它服务的 `@RawResponse()` 装饰器也已删除（2026-11-21，读不到的计数不是可观测性）。排障改靠三件套：`/api/health`（探活）+ `docker logs`（JSON Lines，含 rid）+ 对账八式（账目自洽）。这是 2 人本地/内网使用的有意简化；不再维护指标基数、告警阈值与通知渠道
- **环境变量**（.env，不进仓库）：`DATABASE_URL`（应用运行时，用 `butler_app`）、`MIGRATE_DATABASE_URL`（仅迁移/备份用 `butler_migrate`）、`JWT_SECRET`、`POSTGRES_PASSWORD`、`PORT`、`HTTPS_ENABLED`（站点是否走 TLS，默认 false）、`DB_POOL_MAX`（连接池上限 1~100，默认 10；总连接数 = 本值 × 实例数，须低于 PG `max_connections` 减预留）、`DB_CONNECT_TIMEOUT_MS`（取连接排队超时 50~60000 毫秒，默认 2000）；dev/prod 各一份
- **只增表的数据级不可篡改（2026-10-21 审计加固，兑现 B4 的"双重保证"）**：`operation_logs` / `inventory_records` 除应用层禁改外，**数据库层也禁止** UPDATE/DELETE/TRUNCATE。三个前提必须理解：① `butler` 是 superuser，**superuser 无条件绕过 ACL**（实测 REVOKE 后 `has_table_privilege` 仍 true）；② **表属主同样绕过 ACL**（实测属主 DELETE 成功、非属主被拒）；③ 所以唯一有效形态 = **应用用非属主的普通角色 `butler_app` 连接**，属主保留给迁移账号。迁移 `20261021080000_append_only_grants` 已把两张表属主转给 `butler_migrate` 并授好权限
  - 部署侧必须做：`ALTER ROLE butler_app PASSWORD '<强口令>'` + `ALTER ROLE butler_migrate PASSWORD '<强口令>'`，并把 `DATABASE_URL` 指向 `butler_app`、迁移命令用 `MIGRATE_DATABASE_URL`
  - 验证方式（上线后必做一次）：用 `butler_app` 执行 `DELETE FROM operation_logs WHERE id=1` 应返回 `permission denied`
  - **未切换账号则本约束不生效**（`butler` 是 superuser 且曾为属主）
- **备份**：宿主机 cron 每日 02:00 `pg_dump` 到备份目录，保留 30 天；恢复流程写进部署文档。备份与恢复需用 `butler_migrate`（`butler_app` 无 `pg_dump` 所需的全表权限）
- **每日对账 cron（2026-10-22 补，与备份同形态）**：`scripts/money-reconcile.sh` / `.ps1` 每日 02:30 跑八式恒等式，任一有差异即 `exit 1`（cron 日志可接告警）。**判定不靠 psql 退出码**——查询成功即 0 退出，差异行数是结果不是错误；真正的判定在 `money-reconcile.sql` 末尾的 DO 块（非 0 行就 `RAISE EXCEPTION`）。SQL 由 `server/scripts/money-reconcile.ts` 的 CHECKS 生成（`pnpm reconcile:emit`），`pnpm reconcile:check` 拦住"只改一边"的漂移。用 `butler_app` 纯读即可
- **首次上线 checklist（按序）**：`compose up`（含 PostgreSQL）→ `prisma migrate deploy` → `pnpm probe:tz` + `pnpm probe:lock`（DATABASE_URL 指向生产库：前者断言会话时区与日界分桶、后者断言 version CAS 互斥——换任何 PG 实例必跑，坑 73/74）→ 系统初始化（admin/角色/单位自动创建）→ Excel 导入商品与期初库存 → 修改 admin 密码 → 手动触发一次备份验证 cron 生效
- **分类忽略大小写预检上线预扫（2026-10-25）**：分类保存链路加了同父级忽略大小写查重（与品牌/单位防线对齐）。部署后库里若已有大小写共存对（历史数据），这些分类的**编辑**会被预检拦住——上线前跑一条 SQL 预扫，有对先改名归一：`SELECT parent_id, string_agg(name, ' | ') FROM categories GROUP BY parent_id, lower(name) HAVING count(*) > 1;`（dev 库 2026-10-25 已扫：零共存对）
- **分类归一化唯一索引升级预扫（2026-11-11，坑 178）**：分类唯一约束从 `lower(name)` 升级为 `normalizeForDup`（全角折半/去内部空白/剥零宽）落 `name_norm` 列 + 部分唯一索引（迁移 47/48）。**既有库升级不能一步 `migrate deploy`**（48 的哨兵会因存量行 name_norm 为空而 RAISE 中断）：在宿主机 `cd server` → ①`pnpm exec prisma migrate deploy`（只应用 47 加列）→ ②`pnpm --filter @butler/server db:backfill:name-norm`（回填 brands/units/customers/categories；存量归一重名会打印并 `exit 1`，先改名归一重跑）→ ③`pnpm exec prisma migrate deploy`（应用 48 收尾）。**全新空库直接一步 `migrate deploy` 即可**（无存量行，哨兵空过）。上线后再跑 `pnpm --filter @butler/server probe:name-norm` 应输出「五枚唯一索引就位」
- **会话时区三层防线（2026-10-21 加固，坑 73）**：① compose postgres `command: -c timezone=Etc/UTC`（部署层）；② `PrismaService` 连接参数 `options: '-c timezone=UTC'`（连接层——托管 PG / 恢复演练库 / 手工实例都生效，已实测在服务端默认上海时仍强制 UTC）；③ 启动断言 `SHOW TimeZone` 非 UTC 即**拒绝启动**（静默偏移比启动失败危险得多）。三者同值时幂等，不冲突
- **安全响应头两侧都要配（2026-10-21 审计加固）**：生产前端 HTML/静态资源由 **nginx 直接返回、不经 NestJS**，所以只在 server 侧（helmet）加头等于页面裸奔。分工：NestJS 管 `/api`、nginx 管页面与静态资源，`deploy/nginx.conf` 已配 `X-Content-Type-Options` / `X-Frame-Options` / `Referrer-Policy` / `CSP`。**CSP 与 HSTS 必须按 HTTP/HTTPS 分流**：默认「内网 IP + 80 纯 HTTP」部署下**不得**发 HSTS 或 CSP 的 `upgrade-insecure-requests`（浏览器会把同源子资源升级到 https://，而这台机器没有 TLS → 整站加载失败）。公网 + TLS 时置 `HTTPS_ENABLED=true`，并同步解开 nginx 里的 HSTS 注释与 CSP 末尾的 upgrade 指令——**两侧同时开**，避免半开状态
- **nginx `add_header` 继承陷阱**：`location` 内只要出现任何 `add_header`，就不再继承 server 级的全部 `add_header`。因此每个带 `add_header` 的 location 都必须重复声明安全头，并统一加 `always`（否则 4xx/5xx 不带）。`index.html` 另需 `Cache-Control: no-cache`，否则发版后旧 HTML 引用已删除的 hash 资源 → 白屏
- **`location /` 的头不会下发给 SPA 路由（2026-10-23 实测修正）**：`try_files $uri /index.html` 是**内部重定向**，nginx 按**最终 location** 出响应头——所有深链（`/`、`/login`、`/sale/list`）实际由 `location = /index.html` 出响应。此前 CSP 只写在 `location /` 里，实测 `/`、`/login`、`/sale/list` 三条路径**全部没有 CSP**（静态资源同样缺 CSP 与 `X-XSS-Protection`）。现已把六个头在 `/assets/`、`= /index.html`、`/` 三处声明齐全，验收方式：三条路径逐个 `curl -I` 核 5 个头的有无
- **传输压缩（2026-10-23）**：`deploy/nginx.conf` 开 `gzip on` + `gzip_vary on` + `gzip_min_length 1024` + `gzip_comp_level 6` + **`gzip_proxied any`** + `gzip_types`（css/js/json/xml/svg/plain；**不写 `text/html`**——nginx 对它无条件压缩，写进列表会告警 duplicate MIME type；**不写 woff2/图片**——本身已压缩）。两个理由：①此前零压缩，前端产物按原始体积下发（JS+CSS 2.65 MB → gzip 867 KB，省 67%；entry 两个 preload 633 KB → 202 KB）；②server 侧**没装 compression 中间件**，大列表 JSON 此前也是裸传，`gzip_proxied any` 让 `/api` 反代响应一并压缩（实测 57.8 KB JSON → 2.4 KB）。gzip 属内容协商不是 `add_header`，**不受上面的 location 继承规则影响**，一处生效全局。验收：`curl -sI -H 'Accept-Encoding: gzip' <url>` 应见 `Content-Encoding: gzip` 与 `Vary: Accept-Encoding`；不带该头时 `Content-Length` 等于原始字节。构建 gzip 不是 brotli（nginx 官方镜像默认无 brotli 模块，要上得换镜像）
- **健康检查（2026-10-21 审计加固）**：`/api/health` 已真实探 DB（`SELECT 1`），DB 不可达返回 **503**；`docker-compose.yml` 的 server 服务配了指向它的 healthcheck，nginx 以 `condition: service_healthy` 依赖 server——DB 挂掉时容器被标 unhealthy、nginx 不启动/不转发，而不是"页面全部报系统繁忙但无人发现"。仍为 `@Public()`（探活不能被鉴权挡住）
- **日志轮转**：compose 的 server/nginx 均配 `logging.options`（`max-size: 10m` / `max-file: 3`）。默认 json-file 驱动无上限，长期运行会写满磁盘
- **请求体上限**：NestJS `bodyParser` 显式设 2MB（默认 100KB 会让商品导入 480 行以上必然失败）；nginx `client_max_body_size 10m` 放宽在上层，**413 的文案由应用给出**（可操作的"请减少行数"提示），不是 nginx 默认错误页
- **开发库**：根目录 `docker-compose.dev.yml` —— postgres:17 容器（数据卷持久化、PG 会话时区钉死 Etc/UTC——Prisma Date 参数为不带偏移的 UTC 墙钟文本，见坑 73、账号与 server/.env 的 DATABASE_URL 一致），`pnpm db:up` / `pnpm db:down` 管理
- **代码规范落地**：ESLint 9（flat config，typescript-eslint）+ Prettier 配置于根目录，各包 `lint` script 真实生效
- **网络形态**：公网部署 = 域名 + HTTPS（Let's Encrypt 或云商免费证书）；**纯店内局域网使用 = 内网 IP + 80 端口即可**（免域名免证书），但两种形态下 PostgreSQL 端口绝不对外暴露（仅容器内网互通）
- **打印部署（C-Lodop 主 + 浏览器降级）**：打印电脑安装针打驱动 + 自定义纸张"送货单 241×140"，另装 **C-Lodop 打印服务**（本机 127.0.0.1:8000，官网下载安装）——适配层 `client/src/utils/print/`：页面预探测服务（`clodop.ts`，2.5s 超时会话缓存），在场走静默打印（`delivery-note.ts` 代码模板：241×140 单页、mm 坐标、偏移施加为坐标平移；宋体点阵字——针打原生字体快于浏览器栅格化），不在/失败自动降级 **Print.vue 浏览器打印**（`@page` 自定义纸张，原链路原样保留为兜底）；偏移校准两引擎共用同一存储键（一次校准两处生效），C-Lodop 侧另可指定打印机名（localStorage `butler-print-clodop`）。
- **授权与实测状态**：`delivery-note.ts` 顶部 LICENSE 占位空串 = 试用版（打印件带试用标记），购得授权填四段值。**Lodop 路径待真机冒烟**（M7 针打校准时连打 50 行样单验收，与下方针打坑同流程）；降级链路已 GUI 验证。二联压感纸由打印机一次击打两层，软件无需感知联数；采购单导出 PDF/长图；其余单据打印 v1 不做。
- **多行分页（待实施；浏览器降级路径适用；产品规则见 REQUIREMENTS.md 3.3）**：分页在 JS 里按每页行数把明细切块，渲染多个 140mm 定高页块（`break-after: page`、`overflow: hidden`），**不依赖浏览器自动分页**（它不重复单据头、页脚漂移、一行会被切成两半）；尺寸全部用 mm、行高写死 6mm、`table-layout: fixed`、品名单行裁剪不换行（一行只能占一行，否则页面预算即崩）；每页行数与各区块 mm 高度集中声明并注明"总和 = 140"；偏移校准对每个页块统一生效，预览工具栏显示总页数；退换货凭证（PrintReturn.vue）同纸同逻辑，分页抽共用件。
- **针打坑**：连续纸页长由孔距决定，5.5″ 实为 139.7mm 而非 140mm，驱动自定义纸张长度与 `@page`/C-Lodop `SET_PRINT_PAGESIZE` 须用同一实测值——单页看不出的 0.3mm 多页连打会逐页累加（第 10 页偏 3mm），验收必须连打一张 50 行样单看末页页脚是否漂移
