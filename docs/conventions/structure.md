# 工程结构与技术栈

> 只放「改技术选型 / 加目录 / 挪文件 / 跑哪条命令」之前必须先知道的结构规则。领域规则各归其位：
> API → `backend.md`、前端横切 → `frontend.md`、样式 token → `frontend.md`、金额口径 → `backend.md`。
> **完整命令表在本文件「命令速查」段**（canonical）——AGENTS.md 只留三条高频命令与指向。

## 技术栈（版本以 package.json 实查为准）

- **前端**：Vue 3.5（Composition API + `<script setup>` + TS strict）+ Naive UI 2.45 + Vite 8（`vue-tsc` 做模板类型检查）；服务端状态用 `@tanstack/vue-query` v5（官方 Vue 适配），全局轻状态（token/用户/权限）用 Pinia（persist 落 localStorage），路由 Vue Router 5（按页面懒加载），HTTP Axios 统一封装；通用组合式能力 `@vueuse/core`，浮层定位 `@floating-ui/dom`，金额域 `@butler/money-kernel`；面板分区拖拽裸用 `sortablejs`（坑 60：vue-draggable-plus 跨容器回写缺陷）。
- **表格唯一物种**：`components/ui/table`（**DataTable 数据展示（`data-table/` 独立极简内核）+ EntryTable 开单（沿用 `core/`+`shared/` 旧内核）**，共享外置滚动条与原生 `<table>` 皮肤；TanStack Table 不引入——其状态机在本架构渲染旁路下仅剩适配桥成本）——canonical 文档在组件目录 `README.md`。
- **样式**：Tailwind CSS 4.3（`@tailwindcss/vite` 插件，CSS-first `@theme` 配置于入口 index.css，全量 px 体系 + preflight 基础 reset）；全局自定义 class 已全量迁移为工具类，约定见 `frontend.md`。
- **图标**：`lucide-vue-next`，只经 `<ui-icon name="..." />` 消费（注册表 `components/ui/ui-icon/icons.ts` 唯一出口）。
- **后端**：NestJS 11 + Prisma 7 + PostgreSQL 17（Node 24 LTS，monorepo 各包 `engines` 锁 `>=24`）；参数校验 zod——schema 为 DTO 类型与校验规则的唯一事实源，经自写全局 ZodValidationPipe 接入。
- **认证**：JWT（有效期 7 天，payload 含 userId/username/name/tokenVersion）+ bcrypt 密码哈希。
- **版本策略**：开工时锁定以上大版本，v1 期间不主动升级大版本；选型原则 = 框架跟当前主流稳定版（API 模式不落伍），基础设施（数据库/ORM）取上一个大版本（生产验证最充分）。
- **NestJS 12 评估备忘**：v12（全包 ESM 迁移 + Standard Schema + CLI 重构）生产验证不足，v1 不采用；待沉淀约半年（≥12.3 且生态兼容报告稳定）或需要其特性时再评估。

## 命令速查（canonical；AGENTS.md 只留指针）

> 归属说明：命令属于「工程编排」，与目录/包规则同层，故放本文件。AGENTS.md 每会话自动加载、
> 有 150 行预算，只保留三条高频命令（dev / lint+typecheck / ci）与指向此处的一句话。

### 开发与检查

```bash
pnpm dev              # 全 workspace 并行（三个契约包 watch + server:3300 + client:5700）
pnpm lint             # 全 workspace lint（提交前必跑；含 check-crud 九段骨架门禁）
pnpm typecheck        # 全 workspace 类型检查 + e2e（提交前必跑；e2e 段 = e2e/tsconfig.json，
                      # strict 关闭只做契约漂移检测，API 级护栏族的契约 body 类型在此把关）
pnpm build            # 全量构建（拓扑序：money-kernel → api-contracts → server/client）
pnpm test             # 各包单测（server 用 node --test，api-contracts 含契约测试）
```

### 质量门禁与真库探针（需 dev PG 在线）

```bash
pnpm test:packages      # 包级单测（自带 build:packages）：@butler/money-kernel（金额内核，tsx 直跑 src）+ @butler/api-contracts（契约，含金额 wire schema，吃 dist）
pnpm test:tz            # 双时区跑 server 单测（TZ=Asia/Shanghai 与 TZ=UTC，期望值逐字节一致）
pnpm probe:tz           # 真库日界：会话时区/写入往返/时刻列与 date 列窗口分桶（坑 73/⑪）
pnpm probe:lock         # 真库并发：version CAS 互斥、编辑 vs 作废、过期令牌重放（坑 74）
pnpm probe:crud-brand   # 真库并发写路径：50 并发同行同 version 只 1 成功、失败者不涨版本不留痕、冲突带 currentVersion、空保存不写、2 并发删除只成一次、50 并发 create 同名只建一行、50 并发 batchStatus 只推进一次、2 并发 batchDelete 只删一遍、并发增删下 list 分页同快照
pnpm probe:crud-customer # 客户域：并发互斥/无丢失更新/改名竞速 name_norm 同步/审计同事务/空保存不写/ensure 只建一条/单删被引用 IN_USE 分级（销售·退货）/create 并发同名只建一行/batchStatus·batchDelete skipped 分清/list 分页同快照/options 截断·回填置顶·停用·拼音·通配符转义
pnpm probe:crud-unit    # 同上的单位域版本（无 ensure）：差量不碰 name、batchStatus 的 skipped 分清 already/missing、陈旧令牌带 details
pnpm probe:crud-category # 分类域：结构写全在同一把咨询锁内，验的是锁+版本+唯一索引三层——50 并发改名只 1 成功、反向移动 CATEGORY_CYCLE 且结构不动、同级同名只建一行、并发删父建子无孤儿、陈旧令牌删除带 details
pnpm probe:crud-product # 商品域：50 并发编辑只 1 成功且带 currentVersion、差量不碰未提交字段、并发建档只落一行、并发删除只成一次、并发改价只推进一次、并发期初 Σ流水=账面且每商品 INIT 各一条
pnpm probe:brand-search # 真库 EXPLAIN：商品两段式同时命中两枚索引；品牌 keyword 纯 `search_token` 单路命中一枚 trgm（坑 176 的 OR 双路 2026-11-25 已退役）
pnpm probe:category-lock # 真库等锁上限：占锁 12s 时 5s 让路 + 55P03 映射 + 失败不泄漏锁（坑 124）
pnpm probe:time         # 真库时刻列语义：updated_at 不早于 created_at（坑 76 存续不变量；completed_at 已退役删除）
pnpm probe:orderno      # 真库单号并发：50 并发全成功 + 号不重复 + 允许跳号（坑 83）
pnpm probe:inventory    # 真库库存并发：首插不撞唯一键 + 单 draft 由 DB 互斥 + A1 恒等（坑 91）
pnpm probe:deadlock     # 真库锁序：商品删除与库存变更交叉并发不成环（ABBA 不死锁，失败留痕）
pnpm probe:validation   # 契约接线：逐端点投毒，断言 200 + VALIDATION_FAILED + 中文文案 + details 定位（坑 117）
pnpm probe:schema       # 直查真库：手写对象（表达式/部分/trgm 索引 + CHECK + 扩展）与登记册双向相等 + ACL/只增表不变量 + 根级分类同名唯一的行为断言（BEGIN…ROLLBACK）
pnpm probe:search       # 商品搜索三段：精确阶段不退化成分词 + 2b 兜底切分（跨字段连打）+ 编码档位排序（口径见 backend.md）
pnpm probe:import-v2    # 商品导入 v2：预检 33 断言（逐行状态/缺失清单/文件内重名同码）+ 提交落库/别名拆分/期初 INIT 流水/双价格史/审计/skip·error 策略
pnpm probe:import-counter-lock # 导入取号隔离：200 行导入预分配期间其它自动编码建品不被计数器行锁阻塞
pnpm reconcile          # 真库对账八式：有差异即非 0 退出（金额正确性门禁）
pnpm reconcile:emit     # 由 money-reconcile.ts 的 CHECKS 重新生成 money-reconcile.sql
pnpm reconcile:check    # 校验 .sql 与 CHECKS 一致（防"只改一边"的静默漂移）
pnpm drill:backup       # 备份恢复演练：真 dump→临时库 restore→行数/金额合计比对+对账八式（坑 97）
pnpm check:deploy       # 部署产物结构自检（13 项：Dockerfile/tsconfig/generate/非root/端口…，坑 96）
pnpm build:packages     # 只构建金额内核 → 契约包（dist 类型供 server/client typecheck 与契约包测试消费）
pnpm gate               # 快速门禁：build:packages → lint → typecheck（日常必跑；裸跑 lint + typecheck 吃旧 dist，见坑 227）
pnpm gate:full          # 全量门禁：build:packages → prisma generate → lint → typecheck
                        #            → test:packages → test:client → test:tz → reconcile:check
                        #            → 上述探针 → drill:backup → reconcile（推库前必跑）
```

### 可观测性

已下线（阶段0）：prometheus/grafana/loki/promtail/alertmanager 与 `deploy/observability` 已移除；排障看 `server` 结构化日志与 operation_logs。

### e2e 护栏族

```bash
pnpm e2e pro-table    # ProTable 组件回归（自包含，不依赖 dev 环境）
pnpm e2e:visual       # 视觉基线
pnpm e2e:sale-search  # 销售检索语义
pnpm e2e:return-flow  # 退货流程
pnpm e2e:write-paths  # 主数据与单据写路径（客户/商品/单位品牌/进货/收款）
pnpm e2e:pos-tax      # POS 开票列
pnpm e2e:unit-rules   # 单位壳层语义（空保存/差量启停/冲突两条路/批量 skipped）
```

除 `pro-table` 自包含外，其余均复用真实 dev 环境（5700 / 3300 / PG 全栈在线）；用例数与前置条件见 `testing.md`。

### 数据与生成物

```bash
pnpm db:up            # 起开发库 PostgreSQL 17（docker-compose.dev.yml）
pnpm db:down          # 停开发库
pnpm -r build         # 全量构建（kernel → api-contracts → server/client；契约包改动后用，server 需重启）
cd server && pnpm exec prisma migrate dev --create-only --name add_xxx  # 建表/改表：只导出 SQL
cd server && pnpm exec prisma migrate status           # 迁移状态（按域拆分后共 11 个）
cd server && pnpm exec prisma db seed                  # 系统初始化数据（admin/预置单位）
```

**改表一律先读 `docs/conventions/database.md`（canonical）**——执行序、身份选择、
验收三条、六条红线都在那里。三条不可忘的浓缩：

- **坑 61**：`--create-only` 后必须人工审查 SQL，生成物头部恒有 4 条 trgm `DROP INDEX` 误报，直接 deploy 即废全文检索。
- **坑 61b**：squash 历史迁移时 baseline 只能用 `pg_dump --schema-only`（对完整重放库导出）——`prisma migrate diff` 静默丢掉 14 个 CHECK / 10 个手写索引 / pg_trgm 扩展，且丢了照样 deploy 成功。旧迁移在 git 历史里可 `git show` 取回。
- **坑 61c**：迁移目录不能嵌套、单个迁移只执行 `migration.sql`，所以"按域分类"只能平铺 + `<日期><6位序号>_<域名>` 命名；迁移不包事务，半途失败留半成品库。

## 目录结构

```
butler-pro/
├── pnpm-workspace.yaml      # packages: [client, server, packages/*]
├── tsconfig.base.json       # 共享 TS 配置（strict 等），各包 extends
├── docs/                    # REQUIREMENTS + conventions/ + archive/ + pitfalls + DEPLOY
├── deploy/nginx.conf        # 生产反代（静态长缓存 + /api 反代 + SPA 回退）
├── scripts/                 # backup / check-*.mjs 守护族（client-tokens、deploy-artifacts、contract-drift、comment-style=server 注释风格）
├── packages/
│   ├── money-kernel/        # @butler/money-kernel：Decimal 内核（值对象/公式/错误码），零框架依赖
│   ├── api-contracts/       # @butler/api-contracts：全部 API 契约（zod schema + 端点 + 错误码/权限码常量）
│   │   └── src/             #  纯 zod/TS，无框架依赖；tsup 预构建输出 dist（main/types 指向 dist）
│   │       ├── core/        # 跨域公共原语（endpoint / date-field / errors / validation / text-clean / text-field / money-error-map / constants / zod-locale）
│   │       ├── dictionaries/ product/ sales/ inventory/   # 业务子域文件夹（>=300 行或多子实体即升级，子文件 + 聚合 index）
│   │       ├── tests/       # 全部 *.test.ts + schema 收集器（见 testing.md「测试文件放哪」）
│   │       └── *.ts         # 单实体域：auth / health / customer / system + 包根 index
├── client/                  # @butler/client：Vue 3 前端
│   └── src/                 #  App.vue / main.ts 在根
│       ├── api/             # 类型化 apiClient + define-api + 按域 API 模块（auth/product/sales…）+ toast（discrete 三件）
│       ├── app/             # 应用骨架层：route-manifest.ts 唯一路由清单（kind/path/title/component/meta）+ route-validation.ts 纯校验 + route-records.ts 纯构建 + route-guards.ts 纯认证决策 + login-route.ts + nav/（types/registry/selectors/actions/action-handlers/validation）导航数据层 + router.ts 装配编排（fail-fast / 构建 / 单一守卫管线 / title 同步）；侧栏壳在 components/layout/sidebar/（契约见 client/src/app/README.md）
│       ├── components/      # 全局复用件四桶：domain / layout / shells / ui（见下）
│       ├── composables/     # 通用组合式按域分类（nav/ · tabbar/ 等；cross-domain 指标待迁入）
│       ├── pages/           # 路由页（SFC），按菜单模块分目录；页面私有件留在页面目录内
│       ├── stores/          # pinia：tabbar（auth 随对应里程碑平移）
│       ├── styles/          # 设计 token 三层 + 两生成物 + naive 适配（theme / provider-props / patches，见 frontend.md）
│       └── utils/           # 框架无关纯函数（format / money / money-input / capital / collect-pages / chunk-reload / global-errors）+ print/ 打印体系
│   # 不建 types/（业务类型一律 import 自 @butler/api-contracts）；纯函数单测与实现同目录（`*.test.ts`，node:test + tsx，`pnpm test:client`），UI 质量仍靠 Playwright
└── server/                  # @butler/server：NestJS 后端
    ├── prisma/              # schema/ 按域多文件（datasource+generator 仅在 main.prisma）+ migrations + seed.ts
    └── src/
        ├── common/          # 横切基建与原语：crud / db / exceptions / filters / interceptors / logger（含 OperationLogService）/ middleware / money / pipes / prisma（PrismaService+守卫测试）/ security（守卫/令牌单源/装饰器/密码哈希）/ utils
        ├── config/          # @nestjs/config 类型化配置（env 解析集中于此）
        └── modules/         # auth / health / inventory / customer / product / sale / system（prisma 基建已归 common/prisma，2026-12-06）
            └── <module>/    # controller + service（schema 全在 @butler/api-contracts，模块内不重复定义；模块私有内聚类型就近放模块内）
```

## monorepo 与包规则

- **纯 pnpm workspace，不用 Turborepo/nx**——包数少、全量构建秒级、单人开发，编排工具的缓存与任务图无收益；`pnpm -r build` 原生拓扑序自动保证 money-kernel → api-contracts 先构建。升级触发条件（任一满足再引入 Turborepo，迁移仅需加 turbo.json、零结构改动）：包数 > 5、全量构建 > 1 分钟、多人协作。
- 根 `package.json` 聚合脚本：`dev`（`pnpm -r --parallel dev`，契约包 watch + server + client 并行）/ `build` / `build:packages` / `lint` / `typecheck` / `test` / `db:up` / `db:down` / `e2e*`。
- 包 scope 统一 `@butler/*`，包间依赖用 `workspace:*` 协议；TypeScript strict 全局开启；ESLint + Prettier 统一风格；`.gitignore` 覆盖 node_modules / dist / .env。
- **watch 边界**：packages/* 变更后 client（Vite）热更自动生效；server 需手动重启（契约变更低频，接受此成本）。
- **两个契约包都是标准预构建包**（`tsup` 输出 dist，main/types 指向 dist）——server 的 NestJS 构建只认编译产物，不预构建会导致类型解析失败；开发用 `pnpm -r --parallel dev`。
- **金额内核在 `@butler/money-kernel`**（独立包，零框架依赖，纯函数无类）：`MoneyDecimal` 隔离实例（precision 50 + half-up，端上展示适配层必须复用，禁止自行 clone）+ 值文本层 values.ts（exactMoney/exactMoneyNullable/exactQuantity/exactQuantityNullable/exactRate/roundMoney/sumMoney/sumQuantity/subMoney/negateQuantity 文本与算术 + cmpDecimal/equalsDecimal/isNegDecimal/isZeroDecimal 比较谓词族，string 进 canonical 两位文本出）+ 公式层 formula.ts（discountPrice/discountRateOf/reconcileDiscountRate/lineAmount/taxOf/splitOrderDiscount/allocate/invoiceReference，率入参恒 string；index.ts 按显式清单导出，新增导出必须登记）+ 常量层 `constants.ts`（域前缀 + _TEXT 后缀，同值不同域不共享，钉值测试锁定）+ 实例机制层 `decimal.ts`（MoneyDecimal/dec/normZero/DecInput/isDecimalText/describe，冻结不扩编）+ `MoneyError`。wire 金额 schema（zod 输入/DTO 工厂 + 位宽常量）在 api-contracts `core/money-field.ts`：谓词直调内核，边界常量**一跳再导出内核 constants**（单源；坑 196 修正后确认安全）。包内 `README.md` 是公共 API、公式、不变量与错误码的现行说明。
- **分层口径**：数值内核 money-kernel（string 进 string 出，Decimal 只在函数体内存活）；api-contracts 再导出内核并定义 `MoneyError → ERR.MONEY` 映射（`core/money-error-map.ts`）。server 业务直引内核函数（exactMoney/exactQuantity/exactRate/sumMoney/公式），无门面；前端 `utils/money.ts` 是宽容展示适配层（非法/空输入归 0，页面只经该层、不直引内核）；导入面白名单护栏 `scripts/check-decimal-imports.mjs`（挂 `pnpm lint`）：`decimal.js` 值导入仅限内核 `decimal.ts`，`MoneyDecimal`/`dec` 与 Decimal 算术仅限内核与前端 `utils/money.ts`、`utils/money-input.ts`，`*.test.ts` 豁免，扫描面低于下限即红。依赖方向：`api-contracts → money-kernel`、`server/client → api-contracts`（另依赖 money-kernel）。
- 所有 API 的 zod schema **只**存在于 `@butler/api-contracts`（金额/数量/率字段族在 `core/money-field.ts`），server 模块与 client 一律从 api-contracts import，禁止复制粘贴 schema。
- **契约包内部禁止循环导入**（已踩坑 ③：子模块从 index 导入公共件形成循环，CJS 打包产物求值顺序错乱致 server 启动即崩）：公共构件下沉独立文件（endpoint.ts / number-field.ts），子模块之间、子模块与 index 之间一律从**具体文件**导入。
- `GET /api/health` 健康检查端点（compose healthcheck 用）；dev 模式下 client 的 Vite 将 `/api` 代理到本地 server。

## 后端分层与模块规则

- **controller 永远薄**：只做路由/权限/管道解析与调用 service，零业务逻辑。
- **一个用例 service = 一个用例聚合**，软上限约 300 行；超限按子域拆独立 service（实例：product-import=Excel 导入、product-batch=商品批量操作含移至分类/启停/删除、sale-return=退换货；品牌/单位选项归 dictionaries/brand.service / unit.service；2026-10-24 品牌域——master-data-brand=品牌 CRUD/选项/随手建（240 行，从原基础资料 service 拆出）、master-data-name=档案名忽略大小写查找原语（品牌/单位预检、品牌 ensure、商品导入解析三处合一，此前"同语义"靠自觉）；2026-10-25 单位域——master-data-unit=单位 CRUD/选项（从原基础资料 service 拆出，该 service 至此退役、品牌/单位/分类三域 service 平级）；2026-10-26 controller 按域收口——品牌六端点（list/create/update/delete/options/ensure）从 MasterDataController 与 ProductController 两处收拢为独立品牌控制器（路径与权限码零变更），2026-10-28 又并回 MasterDataController 只留 unit+category）；2026-10-28 目录收拢——product 按子域分 `item/`+`import/`+`dictionaries/`；2026-11-28 商品 item 定稿（2026-12-05 决策层收口后 12 实现文件）——用例 service 按动作一文件：`item/product-create.service.ts`=建档（Create + tx 内落库 applyCreation + buildInsertInput 三态归一单点）、`item/product-update.service.ts`=改档改价（Update+Price）、`item/product-delete.service.ts`=单删、`item/product-query.service.ts`=读侧 Query（280 行）、`item/product-suggest.service.ts`=下拉候选 Suggest（111 行，2026-12-05 自 query 拆出消除单文件双 Injectable）、`item/product-batch.service.ts`=批量三动作（单类仍 ≤300 行）；共享子域独立件：`item/product-code-plan.ts`（编码决策纯函数：create/update/import 三入口一条决策表，auto/keep/manual 判别联合，2026-12-04）、`item/product-code-dispenser.ts`（自动编码发号机：取号/重同步/号段/冲突识别/建档漏斗不变量 assertCreationCode）、`item/product-guard.ts`（错误/CAS/guard 常量）、`item/product-in-use.ts`（删除/换单位资格判定）、`item/product-audit.ts`（纯函数决策单源：审计快照 productAuditSnapshot + 审计列投影 productAuditColumns + 六写命令日志条目 builder，check-crud ARCHIVE_SNAPSHOT 钉点所在，2026-12-05；搜索相位推进已迁 `common/search/engine.ts`）、`item/product-row.ts`（行形状合一与详情行加载，审计件已迁 product-plan）、`item/product-write.ts`（写侧派生键与价格史）、`item/product-diff.ts`（update 三态合并与变更检测纯函数）；`common/search/`（全站检索引擎三件，六列表共用）与 `item/product-lock.ts`（跨模块锁件）独立，不建子文件夹与 barrel；基础资料子域归 `dictionaries/`（brand/unit/category 三域 service + `-plan` 决策层 + brand-search-text/category-tree/reference-lock 共享件），两个 controller（dictionaries.controller 20 端点 + product.controller 15 端点）与 product.module 留根（规则见下条「模块内目录编排」）；子域命名经两翻定稿——2026-10-28 曾统一更名 `master-data`（含契约包 masterDataContracts/client masterDataApi），2026-11-25（1bf0900a）定名回 `dictionaries`（品牌/单位/分类是商品引用的字典，不是主数据），现服务端子目录、契约包 `dictionaries/{brand,unit,category}.ts`+`dictionariesContracts`、client `api/dictionaries.ts`+`dictionariesApi` 全链路同名，master-data 旧名零残留；2026-12-06 sale 决策层收口（对齐 product-plan 范式，wire 零变化；退役 2026-11-30 的 sale-shared/sale-write/sale-return-write 三拼装件）——根机制件（2026-12-07 sale-plan 拆分定稿）：`sale-totals.ts`（零 IO 计价数学：summarizeSaleAmounts 单遍非负闸门汇总（逐行拒负金额/负税额、sumSaleQty 拒负数量，MoneyError 显式抛错；subtotal+taxTotal≡gross）+ calculateSaleOrderTotals（整单优惠直调内核 splitOrderDiscount，返回无冗余 net 键防与开票参考不含税净额撞词）+ calculateSaleReturnAmount（退货退款=Σ行(金额+税额) 复用同一汇总基座，与销售折前合计同源一公式）+ sumSaleQty；2026-12-09 从零重写退役 computeSaleTotals/mergeQtyByProduct/sumQty——明细判重唯一索引下同单不可能重复商品，退货动线直传 lines 与销售/冲正/作废路径同构）、`sale-audit.ts`（六枚单据类审计 builder sale{Create,Update,Cancel}LogEntry + saleReturn{...}LogEntry + saleLogEntry 基座，check-crud SALE_LOG_ENTRY 指向件，自 sale-plan 拆出）、`sale-head.ts`（零 IO 单据头两阶段决策层：基础原语 resolveSaleDocHead（客户 ID 单次解析/仅新客标 customerToValidate/散客钳现结/备注三态）+ 销售单 planSaleOrderHead（计价前意图 requestedDiscount）→ finalizeSaleOrderHead（计价后定稿：Prisma 落库头对象 writeData + 按钳制后 discount 算出的严格类型审计 changed 清单））、`sale-guard.ts`（100% 零 IO 错误与断言单源：双实体错误条目与 CAS 域 SALE_ORDER_CAS/SALE_RETURN_CAS + 分实体精确约束映射 saleOrderWriteGuard/saleReturnWriteGuard（按真实约束/列名隔离，无 P2025 误映射口子，未知 FK 落中性 DATA_CONFLICT）+ 单据状态守卫 isCompletedSaleDoc/assertSaleDocActive + C9 新增差集 diffAddedProductIds + 三枚纯 bigint 商品断言 assertProductsPresent/assertNoDuplicateProducts/assertProductsSellable（升序确定性点名），读侧引入零写侧/Prisma 依赖）、`sale-line.ts`（100% 零 IO 两阶段行决策层：planSaleLines（空/超 SALE_ITEMS_MAX 守卫、折前/折后分标签计价、税率标签归一、自定义行非空文本归一、单次 toDbId，不拖原始 DTO 且延迟分词）→ finalizeSaleLines（按行实际 productId 跑存在性与判重守卫后再构造 searchText，零 unreachable 分支）+ 显式类型纯投影 toSaleItemWriteData（SaleItemWriteData，无重复数值校验））、`sale-lock.ts`（纯 `bigint` 统一窄 `SaleLockTx` 写锁与锁下受控读层：LockedSaleOrder/LockedSaleReturnOrder/LockedSaleItem/SaleProductSnapshot 精确类型与运行期枚举/日期/金额/数量边界守卫 + lockSaleOrderForWrite/lockSaleReturnOrderForWrite（显式驼峰别名 + `to_char` 日期 + FOR UPDATE）+ lockSaleCustomerIfNeeded（收 `customerToValidate` 结构对象防误传原客户）+ loadSaleItems/loadSaleReturnItems（瘦身双列 `product_id/qty` + NULLS LAST 稳定序）+ extractSaleItemProductIds + lockSaleProducts（纯锁，作废路径）+ lockAndLoadSaleProducts（先调 `product-lock.ts` 单表升序 `FOR NO KEY UPDATE` 锁商品再单 SQL JOIN 取快照，同时封死漏锁直读、Prisma 嵌套并发子查询与 PG EPQ 连接丢行，坑 235））、`sale-stock.ts`（moveSaleStock 库存动线唯一出口：出库/冲销售/退货/冲退货四向真相表 NEGATIVE_BIZ（穷举按键表，漏键编译红）+ 非正量入闸 DATA_CONFLICT 正量闸门 + 强制 productId 升序，CHANGE_STOCK_CALLERS 登记所在）、`sale-order-no.ts`（零 IO 规则与格式化层 `resolveOrderNoScope`/`resolveOrderNoDay`/`decodeOrderNoSeq`/`formatSaleOrderNo` + 事务外根连接原子取号 `nextSaleOrderNo`，窄类型 `OrderNoRootDb = Pick<PrismaClient, '$queryRaw' | '$connect'>` 编译期拒收 `tx`、经 `guardDb` 统一翻译 DB 错误）、`sale-search-core.ts`（buildSaleDocKeywordWhere 参数化合一 + withSearchMatched 详情命中标注；三阶梯驱动 runSearchLadder 与相位真相表已迁 `common/search/engine.ts`）+ `item-search-text.ts`；两子域各只有 service 三件——`order/`（sale.service=三命令具名 pipeline：update 为 toDbId→planSaleLines→lockSaleOrderForWrite→assertSaleDocActive→casExpect→planSaleOrderHead→lockSaleCustomerIfNeeded（仅换新客 FOR SHARE，统一 customers→products→inventories 锁序）→loadSaleItems→lockAndLoadSaleProducts（先单表锁「旧∪新」再单 SQL 取新明细快照）→finalizeSaleLines（存在性→判重→定稿）→assertProductsSellable(diffAddedProductIds)→calculateSaleOrderTotals→finalizeSaleOrderHead→rewriteSaleOrderContent 替换件（冲正→删旧→casWrite 写头→createMany 建行→重出）→审计→事务内 detail 回读，create 复用同一单源，sale-query.service=读四形态、list 由阶梯驱动器循环化，sale-dto=诚实 raw 行形状）+ `return/` 同构四件（sale-return.service 与销售单对称走 resolveSaleDocHead/lockSaleReturnOrderForWrite/assertSaleDocActive/casExpect+casWrite/SALE_RETURN_CAS/saleReturnWriteGuard）；`sale.controller.ts` 与 `sale.module.ts` 留根，探针脚本 import 全在 service 类级零改动；2026-12-06 inventory 完全重构定稿（对齐 sale 机制件范式，wire 零变化；退役 380 行写读三合一的 inventory.service 与 `stock/` 目录）——模块根平铺八件：`inventory-plan.ts`（零 IO 纯决策单源：预警三态真相表 classifyStockWarning + SQL 片段真相表 stockWarningConditionSql（stockList 与 stockWarningCount 同源消费）+ adjust 备注装配 buildAdjustRecordRemark（物理底线引用契约 TEXT_LIMITS.remark）+ 审计 builder adjustCreateLogEntry）、`inventory-stock.ts`（库存动线唯一出口：lockStockRow 物理行锁原语 + changeStock 单行原语 + applyOpeningStock（期初统一走 changeStock 同一内核路径，原子 upsert 第二写法退役）+ purgeZeroStockRows；流水 INSERT 是其私有函数全仓唯一写点；check-crud CHANGE_STOCK_CALLERS 排除路径所在）、`inventory-dto.ts`（诚实 raw 行形状 + 行映射，warningType 走 plan 单源）、`inventory-query.service.ts`（读三形态：stockList 搜索三阶梯复用 `common/search/engine` 的 buildSearchPlan 机器、stockWarningCount（WARNED∩enabled 含 negative，与列表 warned 同口径，修正旧实现漏负库存）、recordList（入参用契约 InventoryRecordListQuery，bizType JOIN 分组表读侧私有））、`inventory-adjust.service.ts`（报损报溢九段编排）、`inventory.controller.ts` 与 `inventory.module.ts` 留根、`app.module.ts` 直接挂载（退役 Product/Sale 模块寄生 import）；sale/product 消费方直导函数（moveSaleStock 缩参直导 changeStock；product 三 service 直导 applyOpeningStock/purgeZeroStockRows），`InventoryService` 类整体退役；盘点子域（原 `stocktake/`）已于 2026-11-08 下线删除。
- **纯函数下沉**：不碰 DB 的计算/规范化/规则一律独立 `<domain>-<name>.ts`，必须可独立单测（实例：money、`server/src/common/search/`（forms=三档归一与四形态机器、keyword-query=查询切词、engine=全站检索引擎：品牌解析/相关性排序/三段相位机）、modules/sale/sale-order-no=取号原语、sale-guard=零 IO 单据错误映射与状态/商品纯断言、sale-line=零 IO 两阶段行规划与定稿、`server/src/modules/product/dictionaries/reference-lock.ts`=引用锁与锁内断言（品牌/单位/分类行 FOR SHARE + 不存在/停用/retained 放行，`$queryRaw` 注入可桩测）、`server/src/modules/product/item/product-write.ts`=商品写侧派生（归一/防重比对/价格史）、`item/product-code-plan.ts`=编码三入口决策纯函数、`item/product-code-dispenser.ts`=自动编码发号机、`item/product-guard.ts`=域守卫常量、`item/product-in-use.ts`=删除资格判定、`item/product-row.ts`=行映射与详情行加载（审计快照/审计列投影在 product-audit.ts）、`item/product-audit.ts`=审计快照/日志条目单源（搜索相位决策在 `common/search/engine.ts`）、`item/product-diff.ts`=update 三态差量纯函数（**下沉判据 = 被 ≥2 个 service 文件消费**；2026-11-28 商品域全面下沉成族，2026-11-27「编码随 product.service、更新补丁随 product-update.service」的留置裁决随之退役）、`server/src/common/utils/disabled-message.ts`=档案停用文案单源）。
- **领域写操作收口对称**：库存唯一入口 = inventory 服务的 `changeStock`（事务 + 行锁 + 流水）——sale / purchase / inventory / 商品导入等一律经它改库存，业务模块禁止散写 `inventories` 表（规则 B1）。
- **模块依赖方向**：模块间只通过对方 service 调用、禁止循环依赖；跨模块引用常量放对方模块独立常量文件或契约包，禁止从对方 service 文件 import；**common 不反向依赖任何 module**（只允许 type-only import）。
- **依赖方向（模块内）**：controller → 用例 service → 领域服务/纯函数 → prisma；用例 service 之间禁止互引，共享逻辑下沉为纯函数或领域服务（DB 触碰型共享件同模块下沉独立文件，实例：modules/sale/sale-lock=单据/客户/商品行锁与明细加载单源、sale-stock=库存动线单源）。
- **模块内目录编排（与前端「目录编排」同构）**：模块文件少时先平铺（同域文件统一 `<域>-` 前缀，字母序自然成组）；**文件数超 ~10 个或模块内含 ≥2 个内聚子域时收拢**——①`<模块>.module.ts` 与入口 controller 留在模块根，根目录一眼可见「本模块挂了哪些路由端点」；②用例 service 与纯函数按子域进 `<子域>/`，测试随其实现同目录进同一子域（testing.md「server 与实现同目录」不变，**不**因分目录改集中式）；③单个文件不单独建目录；④不建 barrel/index.ts，显式相对路径导入（`.js` 后缀）。实例：product 分 `item/`（商品主体 + 搜索/守卫/锁件）+ `dictionaries/`（品牌/单位/分类三域 service + 三域纯决策层 `brand-plan.ts` / `unit-plan.ts`（文案/CAS/审计/DTO/搜索阶段决策单源，unit 无搜索决策）与 `customer/customer-plan.ts`（同构五类单源，审计含 ensure 四形）及分类纯决策层 `category-plan.ts`（文案/审计单源）、树件 `category-tree.ts`（纯算法 + 子树 loader）+ 引用锁 `reference-lock.ts`；档案写骨架 `row-delete` / `batch-delete` / `batch-status` 在 `common/crud/`），两个 controller 与 module 留根；sale 分 `order/` + `return/` 两子域 + 根机制件（`sale-totals` / `sale-audit` / `sale-head` / `sale-guard` / `sale-line` / `sale-lock` / `sale-stock` / `sale-order-no` / `sale-search-core` / `item-search-text`）；inventory 模块根全平铺（库存唯一出口 inventory-stock + 读侧 query.service + 决策层 plan + adjust 九段编排 + dto），controller 与 module 留根，无子目录（2026-12-06 重构定稿，退役 stock/ 目录）。system 两个内聚子域收子目录（2026-12-06 从零重写定稿，wire 零变化）——根三件 `page-query.ts`（WITH filtered/page/total 分页 CTE 骨架纯函数，user/log 两读同源）+ `system.controller.ts`（6 端点）+ `system.module.ts`；`user/` 三件：`user-plan.ts`（零 IO 决策单源：classifyUserToggle/classifyUserToggleMiss 真相表、planUserUpdate 差量、userToggleUpdateSql SQL 真相表、四枚账号类审计 builder、toUserDto/检索谓词/行形状）、`user.service.ts`（四写命令，update/resetPassword 走 casWrite）、`user-query.service.ts`；`log/` 两件：`log-plan.ts`（logListConditions 日期窗谓词 + previewDetail 截断规则 + toLogDto 中文标签消费契约映射）+ `log-query.service.ts`；测试随实现同目录
- **锁件命名（2026-11-26 收口）**：专门承载行锁与锁内断言的模块一律 `<资源单数>-lock.ts`（现为 `item/product-lock.ts`、`customer/customer-lock.ts`、`dictionaries/reference-lock.ts`），落位贴被锁表的属主 service（域件随域走），跨域消费方只许 import、禁止另建副本；文件内只放「只为加锁」的 helper——锁读顺带取业务列的留在数据访问层（`product-row.ts` 的 `loadProductDetailRow` / `product-in-use.ts` 的 `loadProductUsageFacts`），锁与库存变更或事务包裹强耦合的留 service 方法（`lockStockRow`；删除域的 products/inventories 行锁已收进 `loadProductUsageFacts`，2026-12-04）；`lock-*` 前缀不再新增。
- **没有权限层**：系统无权限码（2026-11-02 取消），端点只需登录态；服务层不写 `hasPermission` 之类的字段过滤，敏感动作的边界靠 operation_logs 留痕与状态机（如已作废不可再改）。

## 前端落位与命名

- **私有件不外溢**：页面私有组件/逻辑一律留在 `pages/<模块>/`，跨页复用才提升 `components/`；与页面有联动契约的组件（如分类面板的 selected 语义）不进 `components/`。
- **拆分触发**：单文件组件超 ~250 行或混入 ≥2 种职责（服务端状态接线 / 纯映射计算 / 复杂渲染逻辑 / 独立表单块）即拆。
- **按职责落位（决策顺序自上而下）**：纯计算/映射、不碰响应式 → 同目录 `<域>-<用途>.ts`（产出框架视图模型的也算此类，放页面目录；`utils/` 仅收框架无关纯函数）；服务端状态接线（query/mutation/invalidate）→ 同目录 `use-<域>.ts` composable，出现第二个消费页再升全局 `composables/`；独立 UI 块 → 同目录子组件 `.vue`。
- **目录编排**：模块文件少时可先平铺（同域文件用 `<域>-` 前缀，字母序自然成组），文件数超 ~10 个即收拢——①路由页留在模块根目录、文件名与 router 一一对应，根目录一眼可见「本模块有哪几个页面」；②非路由文件按「谁消费」落子目录：只服务一个路由页的进 `<页面名>/`，自成一体的子功能（有自己的容器 + `use-*` 服务端状态、≥3 文件）进 `<功能名>/` 与页面目录平级，不往页面目录里套第三层；③单个文件不单独建目录，跟随其消费页进 `<页面名>/`；④不建 barrel/index.ts，显式相对路径导入。
- **组件命名**：组件文件一律 PascalCase（`CategoryPanel.vue`），模板内标签一律 kebab-case（`<category-panel />`，含 naive 组件 `<n-button>`，eslint `vue/component-name-in-template-casing` 强制）。
- **每个 SFC 必须 `defineOptions({ name: 'Xxx' })`** 且全仓唯一：路由页取路由 `name`（共用组件的路由用 `meta.cacheName` 指向的名，如 `ProductForm`，它是 KeepAlive 缓存钥匙）；无路由 name 的打印/登录页取「模块+页」唯一驼峰名（`SalePrint`）；其余组件 = 文件名同名 PascalCase（保证全仓唯一，编辑器快速切换与全局搜索不混淆）。
- **页面目录归属跟菜单/路由走、不跟后端模块走**：客户页在 `pages/customer/`，路由 `/customer`。
- **components 四桶**（新组件按此准入；拿不准放哪个桶 = 信号，它可能该留在 `pages/`）：①`layout/` 应用骨架——只在 AppLayout 挂载一次的壳件（AppLayout、header/、sidebar/、tabbar/ + AppErrorBoundary）；②`shells/` 页面骨架——整页级骨架与成品模板（新前端已落 ListShell / FormShell，契约见其 README；旧版 DocShell / DocDetailShell / DictionaryPage 参考 `legacy-client/src/components/shells/`）。
- ③`ui/` 业务无关通用件（换一个项目理论可整包搬走）：app-icon/、table/（DataTable + EntryTable 表格家族）、MoneyInput、field-row/、SearchInput、SearchBar + SearchBarFilters、ModalForm、DateRangeFilter、RowActions、StatStrip、PrintToolbar + print-paper-css.ts、use-select-all-on-focus.ts。
- ④`domain/` 领域绑定控件（挂 butler 领域实体 + 跨 ≥2 页复用）：CustomerSelect / CategoryCascader + 非组件适配器 product-suggest.ts。
- **四桶配套规则**：**单文件不建目录**（平铺在桶根，只有 pro-table / field-row 这类多文件单元才配文件夹）；不用 `common/` / `business/` 这类无信息量桶名。
- **数据流单向**：容器（持有服务端状态与选中契约）调 composable 发生全部 mutation；子组件哑化——UI 态自查、服务端动作 emit 外抛；权限判断容器一次 `has()` 后以 `editable` 之类 props 下传，子组件不各自调 `usePermission`。
- **先例 `pages/product/`**：根目录 4 个路由页（List / Form / Brand / Unit）+ `list/`（product-columns.ts 列定义、PriceEditCell.vue 双击改价）+ `import/`（ImportWizard.vue 导入向导）+ `category/`（CategoryPanel.vue 容器 / CategoryTree.vue 树视图 / CategoryEditModal.vue 哑弹窗 / category-tree-options.ts 纯映射 + ALL 哨兵 / use-category-actions.ts 服务端状态 / use-panel-layout.ts 布局态）+ `form/`（use-product-form.ts、CreatableSelect.vue）。
- **先例 `pages/customer/`**：列表页 `Customer.vue` + 详情抽屉 `CustomerDetailDrawer.vue` + 页面表单（`CustomerForm.vue` + `use-customer-form.ts`，FormShell 模式）——一个组件挂 2 条路由（客户新增/编辑），`meta.cacheName: 'CustomerForm'` 共用 + `:key="route.fullPath"` 保证换路由重挂载不串值；编辑装载走 detail 端点。
- **先例 `pages/sale/`**：8 个路由页留在根；`line/` 行编辑内核（trade-line / use-sale-lines / sale-suggests / BatchRateHeader，POS 与退货共用）、`pos/`（pos-line-columns、use-order-source）、`return/`（return-line-columns、use-return-lines）、`panes/`（订单/退货明细底窗 + 列定义 + 共用 use-pane-height）。
