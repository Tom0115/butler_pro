# 工程结构与技术栈

> 原 AGENTS 9.1 / 9.2 / 9.45 / 9.46 迁入（2026-09-22 分层拆分）。改技术选型或目录规则先读这里。


- **前端**：Vue 3.5（Composition API + `<script setup>` + TS strict）+ Naive UI 2.45 + Vite 8（`vue-tsc` 做模板类型检查）；服务端状态用 **TanStack Query v5 的官方 Vue 适配 `@tanstack/vue-query`**，全局轻状态（token/用户/权限）用 **Pinia**（persist 插件落 localStorage），路由 **Vue Router 5**（按页面懒加载），HTTP 用 **Axios** 统一封装；通用组合式能力（localStorage 持久化、防抖等）用 **@vueuse/core**，列表拖拽用 **vue-draggable-plus**（SortableJS 的 Vue3 封装，2026-09-18 自 EntryTable 面板拖拽引入）；表格双栈——**新页面统一 `components/ui/pro-table`**（2026-10-03：TanStack Table v9 `@tanstack/vue-table` headless 引擎 + 自有皮肤，display/entry 双形态，canonical 文档在组件目录 README），存量数据网格 AG Grid Enterprise 36 仅经 `components/ui/data-table` 二次封装使用（业务代码禁止直接 import `ag-grid-*`）；图标统一 **lucide-vue-next**（经 `components/ui/ui-icon/UiIcon.vue` 的 `<ui-icon name="..." />` 消费，图标注册表唯一出口）；**原子 CSS = Tailwind CSS 4.3**（2026-09-07 接入：`@tailwindcss/vite` 插件，CSS-first `@theme` 配置于入口 index.css，全量 px 体系 + preflight 基础 reset；全局自定义 class 已全量迁移为工具类，约定见 frontend.md）
- **后端**：NestJS 11 + Prisma 7 + PostgreSQL 17（**Node 24 LTS，本机已装 24.20.0**，monorepo 各包 `engines` 字段锁定 `>=24`）；参数校验 **zod**（schema 为 DTO 类型与校验规则的唯一事实源，自写全局 ZodValidationPipe 接入）
- **认证**：JWT（有效期 7 天，payload 含 userId/roleId/name）+ bcrypt 密码哈希
- **版本策略**：开工时锁定以上大版本（pnpm 依赖写死），v1 开发期间不主动升级大版本；选型原则 = 框架跟当前主流稳定版（API 模式不落伍），基础设施（数据库/ORM）取上一个大版本（生产验证最充分）；具体小版本以 `npm view <pkg> version` 实查为准
- **NestJS 12 评估备忘**：v12（2026 Q3 发布，全包 ESM 迁移 + Standard Schema + CLI 重构）刚出、生产验证不足，v1 不采用；待 12.x 沉淀约半年（≥12.3 且生态兼容报告稳定）或需要其特性时再评估升级



```
butler-pro/
├── pnpm-workspace.yaml      # packages: [client, server, packages/*]
├── tsconfig.base.json       # 共享 TS 配置（strict 等），各包 extends
├── .gitignore / .env.example
├── docs/                    # 需求文档
├── packages/
│   ├── api-contracts/       # @butler/api-contracts：全部 API 契约（zod schema + 端点定义 + 错误码联合类型）
│   │   └── src/             #  纯 zod/TS，无任何框架依赖；tsc 预构建输出 dist（main/types 指向 dist）
│   └── money-core/          # @butler/money-core：金额计算内核（常量/形态校验/Decimal 运算/公式），前后端共用
│       └── src/             #  纯 decimal.js/TS，无框架无 zod；tsup 构建 esm+cjs+dts（同 contracts 配方）
├── client/                  # @butler/client：Vue 3 前端
│   └── src/
│       ├── api/             # 类型化 apiClient 封装 + toast（discrete message/dialog 唯一弹点）
│       ├── components/      # 全局复用组件（data-table、app-icon、money-input、select、print、layout 等）
│       ├── composables/     # 通用组合式函数（usePermission / usePagination / useDebounced / confirmWithReason 等）
│       ├── pages/           # 页面（SFC），按菜单模块分目录；页面私有组件留在页面目录内，跨页复用才提升到 components/
│       ├── store/           # pinia（auth，persist 到 localStorage key butler-auth）
│       ├── utils/           # 纯函数工具（金额格式化、大写金额转换等，框架无关）
│       └── router/index.ts  # 路由表 + 守卫
│   # 不建 types/（业务类型一律 import 自 @butler/api-contracts）；不建前端单测目录（质量靠 Playwright）
└── server/                  # @butler/server：NestJS 后端
    ├── prisma/              # schema/（按域多文件：main/system/product/partner/purchase/sale/inventory/fund，datasource+generator 仅在 main.prisma）+ migrations + seed.ts（Prisma CLI 标准位置，勿放 src/）
    └── src/
        ├── common/          # guards / filters / interceptors / decorators / zod-pipe
        ├── config/          # @nestjs/config 类型化配置（env 解析集中于此）
        └── modules/         # auth / product / purchase / sale / inventory / fund / report / system
            └── <module>/    # controller + service（schema 全在 @butler/api-contracts，模块内不重复定义；模块私有内聚类型就近放模块内）
```

**工程规则：**

- **monorepo 工具：纯 pnpm workspace，不用 Turborepo/nx**——4 个包、全量构建秒级、单人开发，编排工具的缓存与任务图无收益；`pnpm -r build` 原生拓扑序自动保证 money-core → contracts 先构建。升级触发条件（任一满足再引入 Turborepo，迁移仅需加 turbo.json、零结构改动）：包数 > 5、全量构建 > 1 分钟、多人协作
- 根 `package.json` 聚合脚本：`dev`（`pnpm -r --parallel dev`，contracts tsc --watch + server + client 并行）/ `build` / `lint` / `typecheck` / `test`
- **watch 边界**：contracts 变更后 client（Vite）热更自动生效；server 需手动重启（约 3 秒，schema 变更低频，接受此成本）
- pnpm monorepo，包 scope 统一 `@butler/*`，包间依赖用 `workspace:*` 协议
- **api-contracts 是标准预构建包**（`tsc` 输出 dist，main/module/types 三入口指向 dist）——server 的 NestJS 构建只认编译产物，不预构建会导致类型解析失败；开发时用 `pnpm -r --parallel dev`（contracts watch + server + client 并行）
- **money-core 是金额口径唯一实现包**（2026-09-20 下沉）：常量（MAX_MONEY_2/4、折扣率范围）+ 金额文本形态校验 + Decimal 计算内核（隔离实例 precision 50 + half-up，**端上展示适配层必须复用其导出的 MoneyDecimal，禁止自行 clone**）+ 业务公式（折扣价/行金额/最大余数法分摊）+ MoneyError；构建与 watch 同 contracts 配方（tsup esm+cjs+dts）。依赖方向：`api-contracts / server / client → money-core`（内核不依赖任何包）。分层口径——**wire 语义（zod schema、错误码）归 contracts，数值规则归 money-core**：契约包 money.ts 只留 zod 工厂并再导出常量/谓词（契约面稳定）；server `common/utils/money.ts` 是 `export * from '@butler/money-core'` 的再导出垫片（22 处调用点路径不变，MoneyError 由全局异常过滤器 instanceof 消费，类身份全局唯一）；前端 `utils/money.ts` 是宽容展示适配层（非法/空输入归 0 而非 fail-fast，页面照旧只从 utils/money 导入、禁止直接 import 内核）；内核单测在 money-core（原 server money.test.ts 随迁），改金额口径必须带测试
- 所有 API 的 zod schema **只**存在于 `@butler/api-contracts`，server 模块与 client 一律从该包 import，禁止复制粘贴 schema
- **契约包内部禁止循环导入**（已踩坑：子模块从 index 导入公共件形成循环，CJS 打包产物求值顺序错乱导致 server 启动即崩）：公共构件下沉到独立文件（endpoint.ts / constants.ts），子模块之间、子模块与 index 之间一律从**具体文件**导入
- `GET /api/health` 健康检查端点（compose healthcheck 用）
- M1 起即 `git init`（当前目录尚非 git 仓库）；.gitignore 覆盖 node_modules / dist / .env
- TypeScript strict 全局开启；ESLint + Prettier 统一风格；dev 模式下 client 的 Vite 将 `/api` 代理到本地 server



- **controller 永远薄**：只做路由/权限/管道解析与调用 service，零业务逻辑（现状已达标）
- **一个用例 service = 一个用例聚合**，软上限约 300 行；超限按子域拆独立 service
  （实例：purchase-inbound=入库管道、product-import=Excel 导入、product-batch=商品批量操作
  （移至分类/启停/删除）、sale-return=退换货、
  fund-balance=余额推导/往来下钻；品牌/单位选项归 CatalogService，商品 service 不代管）
- **纯函数下沉**：不碰 DB 的计算/规范化/规则一律独立 `<domain>-<name>.ts`
  （实例：money、fund-fifo、sale-payment.rules、product-duplicate、purchase-calc、search-text、
  common/utils/order-items=单据明细防重），必须可独立单测
- **领域写操作收口对称**：库存唯一入口 changeStock（B1）；资金流水唯一入口
  FundLedgerService（recordSettlement/deleteSettlements + FIFO 重算一体）——销售/采购等
  业务模块禁止散写 payment_records（与 B1 同构，2026-09-03 补齐）
- **依赖方向（模块内）**：controller → 用例 service → 领域服务/纯函数 → prisma；
  用例 service 之间禁止互引，共享逻辑下沉为纯函数或领域服务
  （DB 触碰型共享件同模块下沉独立文件，实例：purchase-lock=采购单行锁/供应商前置校验）
- **跨模块引用常量**：放对方模块独立常量文件或契约包，禁止从对方 service 文件 import
- **权限判断收口（2026-09-05）**：服务层字段过滤/业务校验用 `hasPermission(operator, code)`
  （auth.decorators），端点声明 `@RequirePermissions(...codes)` 参数已类型化为
  `PermissionCode`——拼错权限码编译期报错，禁止散写 `(permissions ?? []).includes('…')`



- **私有件不外溢**：页面私有组件/逻辑一律留在 `pages/<模块>/`，跨页复用才提升 `components/`；
  与页面有联动契约的组件（如分类面板的 selected 语义）不进 `components/`。
- **拆分触发**：单文件组件超 ~250 行或混入 ≥2 种职责（服务端状态接线 / 纯映射计算 /
  复杂渲染逻辑 / 独立表单块）即拆。
- **按职责落位（决策顺序自上而下）**：
  纯计算/映射、不碰响应式 → 同目录 `<域>-<用途>.ts`（产出框架视图模型的也算此类，放页面目录；
  `utils/` 仅收框架无关纯函数）；
  服务端状态接线（query/mutation/invalidate）→ 同目录 `use-<域>.ts` composable，
  出现第二个消费页再升全局 `composables/`；
  独立 UI 块 → 同目录子组件 `.vue`。
- **目录编排（2026-09-10 定稿，随 pages/product 收拢确立）**：模块文件少时可先平铺（同域文件用
  `<域>-` 前缀，字母序自然成组），文件数超 ~10 个即按下面规则收拢——
  ①路由页留在模块根目录、文件名不动，与 router 一一对应，根目录一眼可见"本模块有哪几个页面"；
  ②非路由文件按"谁消费"落子目录：只服务一个路由页的进 `<页面名>/`（`list/`、`form/`），
  自成一体的子功能（有自己的容器 + `use-*` 服务端状态、≥3 文件）进 `<功能名>/`（`category/`），
  与页面目录平级，不往页面目录里套第三层；单个文件不单独建目录，跟随其消费页进 `<页面名>/`；
  ③**组件命名（2026-09-15 定稿，全仓 76 个 SFC 已迁移）**：组件文件一律 **PascalCase**（`CategoryPanel.vue`），
  模板内标签一律 **kebab-case**（`<category-panel />`，含 naive 组件 `<n-button>`，eslint
  `vue/component-name-in-template-casing` 强制）；**每个 SFC 必须 `defineOptions({ name: 'Xxx' })`** 且全仓唯一——
  路由页取路由 `name`（共用组件的路由用 `meta.cacheName` 指向的名，如 `ProductForm`，它是 KeepAlive 缓存钥匙）、
  无路由 name 的打印/登录页取"模块+页"唯一驼峰名（`SalePrint` / `PurchasePrint`）、其余组件 = 文件名同名
  PascalCase（保证全仓唯一，编辑器快速切换与全局搜索不混淆）；
  ④不建 barrel/index.ts，显式相对路径导入；
  ⑤页面目录归属跟菜单/路由走、不跟后端模块走：客户、供应商页已从 `pages/product/` 移到
  `pages/partner/`（路由仍为 `/customer`、`/purchase/supplier`，后端模块与权限码仍是 product.*）。
- **components 四桶（2026-09-15 定稿，全量迁移完成）**：全局组件按职责分四个目录，新组件按下述准入落位，
  拿不准放哪个桶 = 信号，它可能还该留在 `pages/` 里——
①`layout/` 应用骨架：只在 AppLayout 挂载一次的壳件，按区域分子目录（AppLayout；header/ =
AppHeader、UserDropdown；sidebar/ = AppSidebarNav、SidebarSubmenuPopup、use-sidebar-hover-intent；
tabbar/ = AppTabBar、use-tabbar-pan、use-tabbar-context-menu）+ AppErrorBoundary；
②`shells/` 页面骨架（原 `page/` 桶，2026-09-20 更名——解除与 `pages/` 的撞名）：整页级骨架与成品
模板（ListShell/FormShell/DocShell/CatalogPage）；
③`ui/` 业务无关通用件：换一个项目理论可整包搬走（ui-icon/ = UiIcon+icons.ts、MoneyInput（单文件上提 ui 根平铺，输入规则层在 utils/money-input.ts——2026-09-21 归位，EntryTable 与组件共用且为框架无关纯函数）、SearchInput、
pro-table/（统一表格双形态，2026-10-03）、entry-table/（服役冻结）+ table-kernel/（其列工程内核）、data-table/（AG Grid 存量数据网格）、PrintToolbar+print-paper-css.ts、line-items.ts 明细行原子、FilterBar、
StatStrip——后两者为页面内块级展示件，Dashboard 等非骨架页也在消费）；
  ④`domain/` 领域绑定控件：准入 = 挂 butler 领域实体 + 跨 ≥2 页复用（CustomerSelect/SupplierSelect/
  ProductSelect/CategoryCascader/PaymentMethodSelect，以及非组件的领域适配器如 product-suggest.ts = EntryTable 商品候选）；
  配套规则：**单文件不建目录**（平铺在桶根，只有 data-table 这类多文件单元才配文件夹）；
  不用 `common/`/`business/` 这类无信息量桶名。
- **数据流单向**：容器（容器组件持有服务端状态与选中契约）调 composable 发生全部 mutation；
  子组件哑化——UI 态自查、服务端动作 emit 外抛；权限判断容器一次 `has()` 后以
  `editable` 之类 props 下传，子组件不各自调 `usePermission`。
- **先例**：`pages/product/` = 根目录 4 个路由页（list / form / brand / unit）
  + `list/`（product-columns.ts 列定义、ImportModal.vue + import-xlsx.ts 导入）
  + `category/`（CategoryPanel.vue 容器 / CategoryTree.vue 树视图 / CategoryEditModal.vue 哑弹窗 /
  category-tree-options.ts 纯映射 + ALL 哨兵 / use-category-actions.ts 服务端状态 / use-panel-layout.ts 布局态）
  + `form/`（use-product-form.ts、CreatableSelect.vue）。`CreatableSelect.vue` 与 `use-panel-layout.ts`
  本质通用，出现第二个消费方时分别升 `components/domain/`、`composables/`。
  `pages/partner/`（2026-09-15）= 列表壳（Customer.vue / Supplier.vue 包 PartnerPage.vue 的 kind 分支）
  + 页面表单（PartnerForm.vue + use-partner-form.ts，FormShell 模式；一个组件挂 4 条路由——
  客户/供应商 × 新增/编辑，形态由路由 `meta.kind` 区分，`meta.cacheName: 'PartnerForm'` 共用 +
  `:key="route.fullPath"` 保证换路由重挂载不串值）；供应商/客户编辑装载走 detail 端点。

