# butler-pro AI 协作开发手册

> 本文件由 ZCode **每次会话自动加载**，是 AI 的工作手册与约束来源。
> 内容分两部分：**第一部分 = 工作流与铁律**（日常每次都要遵守）；**第二部分 = 开发约定全文**（自 REQUIREMENTS.md 第 9 节完整迁入，编码时严格遵守）。
> 产品需求（功能、页面、表结构、业务规则公式、里程碑）见 `docs/REQUIREMENTS.md`，按下方文档地图按需加载。

---

## 第一部分：工作流与铁律

### 工作流（每个工作单元固定执行）

```
1. 开工：读本文件（自动加载）→ 按文档地图加载本里程碑相关章节
2. 编码：严格遵守铁律与开发约定
3. 完成：pnpm lint && pnpm typecheck 全绿 → 按 docs/acceptance/M*.md 清单 GUI 自检 → git commit（pre-commit 钩子自动复检）
4. 沉淀：踩到新坑 → 回写「已知坑」；新决策 → 回写对应文档；两者都不许只留在对话里
```

### 铁律速查（违反 = bug；详细依据见第二部分与 REQUIREMENTS.md 第 6 节）

1. **API 全 POST**：`POST /api/<模块>/<动作>`；GET 例外仅 `/api/health`，不设其他例外
2. **响应协议四字段**：`{ code, message, data, details? }`；401/403/500 保留真实状态码
3. **错误码用 `ERR.*` 常量**（嵌套组织、叶子值扁平），禁止散写字符串
4. **跨端常量唯一来源 = api-contracts**（constants.ts 等），前后端禁止散写字面量；金额域常量/口径的物理源在 @butler/money-core（契约包再导出）
5. **契约包内部禁止循环导入**：公共件下沉独立文件，一律从具体文件导入，不从 index 导入
6. **schema 只在 api-contracts**：前后端 import，禁止复制粘贴
7. **库存唯一入口**：改动库存必须走 inventory 服务（事务 + 行锁 + 流水），禁止直写 inventories 表
8. **只增不改表**：inventory_records / operation_logs 仅 INSERT/SELECT
9. **计算收口**：库存/金额/余额/付款状态由服务层计算，前端不传不存计算结果
10. **作废仅管理员**；未作废单据随时可编辑（系统自动冲正修正）
11. **时间序列化**：后端输出格式化字符串（`YYYY-MM-DD HH:mm:ss`），前端纯展示不转换
12. **权限**：接口层 Guard 按权限码校验，不信任前端；成本/毛利字段按角色过滤输出
13. **竞态防线（B7）**：check-then-act 不是正确性保证——Prisma 写操作包 guardDb() 兜 P2002/P2025，唯一性交给 DB 唯一索引，业务路径禁用 findUniqueOrThrow

### 命令速查

```bash
pnpm dev              # 四包并行（money-core watch + contracts watch + server:3000 + client:5600）
pnpm lint / typecheck # 全 workspace 检查（pre-commit 也会跑）
pnpm db:up / db:down  # 开发库 PostgreSQL 17（docker-compose.dev.yml）
pnpm --filter @butler/api-contracts build   # 契约包改动后构建（server 需重启）；money-core 同理（pnpm --filter @butler/money-core build）
cd server && pnpm exec prisma migrate dev --name xxx   # 建表/改表（非交互环境用 --create-only + deploy）
cd server && pnpm exec prisma db seed                   # 系统初始化数据（角色/admin）
```

### 已知坑速查（详见第二部分 9.9，踩新坑回写此处与 9.9）

1. **改了没生效** → 先重启对应 dev server，`curl http://localhost:5600/src/<文件>` 校验内容与磁盘一致，再排查代码
2. **prisma generate 后编辑器报旧类型** → 重启 TS 语言服务；以 `tsc --noEmit` 为准
3. **契约包 dist 重建后 server 崩** → 重启 server（它 require 编译产物）
4. **pnpm 装依赖后构建报错** → 检查 pnpm-workspace.yaml `allowBuilds` 白名单
5. **git CRLF 警告** → 无害可忽略
6. **表格内浮层被裁剪 / 列宽拖拽掉帧（React 时期坑，Vue 版表格走 AG Grid 已不适用）** → 历史记录见 9.9 ⑮
7. **AG Grid 列宽持久化被重置/回写污染** → 见 9.9 ⑯（持久化宽度必须渲染期合并进 colDefs，勿用 applyColumnState；Vue 版 widths 必须 shallowRef）
8. **AG Grid 行内可编辑控件打字丢焦点** → 见 9.9 ⑰（Vue 用 Options API `methods.refresh` 返回 true，禁止无 refresh 的函数式）
9. **重构 import 后页面报"xxx is not defined"但 typecheck 全绿** → 坑①变体，先重启 dev server，勿排查代码（见 9.9 ⑱）
10. **vue-query 返回值在脚本里丢响应性/模板里渲染出 Ref 对象** → 见 9.9 ⑲（useQuery/useMutation 一律 setup 顶层解构）
11. **日期选择器存进去的日期格式不对（大小写不报错但值错）** → 见 9.9 ⑳（naive 日期 token 是 date-fns 风格 yyyy-MM-dd）
12. **DataTable 表格 DOM 完整但视觉一片空白（表格"不显示"）** → 见 9.9 ㉓（AgGridVue 必须显式 width/height 100%，Vue 封装没有 React 版的默认挂载高度）
13. **表头 ⋮ 菜单点开后，鼠标移到菜单卡片上菜单立即消失** → 见 9.9 ㉔（自定义 CSS 隐藏菜单按钮必须豁免 `.ag-has-menu-open` 状态——弹层锚定在按钮上，按钮 display:none 即销毁菜单）
14. **pnpm install/exec 对任何源立即 ECONNREFUSED（浏览器直连该源明明可达）** → 见 9.9 ㉕（pnpm 全局代理 config.yaml 写死 127.0.0.1:7890，代理软件未启动时全部请求被拒；临时注释 proxy/httpsProxy 两行走直连，装完恢复）
15. **naive NScrollbar 想把滚动条画到容器外（如侧栏边界外）后，滚动突然失效** → 见 9.9 ㉖（wrapper 从 overflow:hidden 改 visible 后 flex 最小高度回到内容高度，须自行补 flex-1 min-h-0；rail 位置用 `--n-scrollbar-rail-right-vertical-right` 变量负偏移）
16. **naive 表单下拉已选值、保存却报"请选择 xx"（数值/数组字段）** → 见 9.9 ㉗（async-validator 对带 trigger 的 required 规则按 string 校验，数值 id 必须显式 `type: 'number'`，级联路径 `type: 'array'`）
17. **NSelect `#action` 插槽里放按钮/输入框，一点菜单就关；或回车误选高亮项** → 见 9.9 ㉘（naive 对 action 区 mousedown 不 preventDefault，聚焦中的按钮被 v-if 卸载后焦点顺延到菜单内 FocusDetector 触发关闭；按钮加 `mousedown.prevent`、输入框卸载前 `focusInput()` 回焦、区域 `keydown.stop`）
18. **单元格文本 span ↔ 原位 input 切换时文字跳动（上下 1px / 右对齐列往左跳或消失）** → 见 9.9 ㉙（input 作 flex 子项须 `height:auto` 与 span 同为居中行盒——`height:100%` 时 Chrome 内部居中的像素吸附低 1px；UA 样式写死 `text-align:start` 须 `inherit`；自动最小宽度≈170px 须 `min-width:0`）
19. **EntryTable 拖宽列后表格不出横向滚动条、重置缩不回** → 见 9.9 ㉚（滚动容器 `contain: inline-size` 阻断表格 min-width 沿 flex 链传染；min-width 中弹性列按下限计，禁引用会被自身影响的渲染宽）
20. **NPopover teleport 浮层里组件 CSS 变量静默失效（颜色透明/边线变黑，不报错）** → 见 9.9 ㉛（teleport 到 body 断了组件根的变量继承链，变量声明须组件根与浮层根两处共享；var() 引用拼错变量名同症，dump `getComputedStyle().getPropertyValue` 排查）
21. **SortableJS 拖拽的合成事件 GUI 测试"没反应"** → 见 9.9 ㉜（落点绑 mouseup 而非 pointerup；重排靠 50ms 轮询在后台标签被节流；ghost 等 rAF；测试行必须在滚动可视区内）
22. **跳格后 input 无焦点无全选、且只有往行首方向跳才坏（方向性 bug）** → 见 9.9 ㉝（函数 ref 的卸载 null 回调按 DOM 序晚于新格挂载，单例引用登记必须带属主守卫）
23. **naive 组件（如 n-scrollbar）上写 scoped 样式/`:deep` 全部不生效，class 却在** → 见 9.9 ㉞（scopeId 不穿透 naive 的双层组件封装；样式走 attrs 内联或 content-style/xxx-style 等声明式 props）
24. **EntryTable 接入后单据头/结算区消失、表格不满宽，看似"页面崩了"但无报错** → 见 9.9 ㉟（页根必须三段式骨架 `flex h-full w-full flex-col`：表格区 flex-1 min-h-[340px]、结算区 flex-none——组件 height:100% 链吃掉无契约页根的整屏高度，兄弟节点被 overflow-hidden 裁掉）
25. **无关重构后 vue-tsc 突报 TS1261 大小写冲突（NTFS 平时蒙混）** → 见 9.9 ㊱（磁盘/索引/import 串三者大小写漂移，import 串以磁盘实际文件名逐字为准；Linux 构建环境会直接 Module not found）
26. **滚动容器内绝对定位浮层：滚动后整体错位/溢出不裁剪/不跟随（scrollTop=0 时一切正常）** → 见 9.9 ㊲（容器漏 position:relative、包含块上漂到外层；浮层几何 e2e 必须带 scrollTop>0 场景）

### 文档地图

| 要做什么 | 读哪里 |
|---|---|
| 产品功能范围 / 页面交互细节 | docs/REQUIREMENTS.md 第 3、4 节 |
| 表结构 / 字段设计 | docs/REQUIREMENTS.md 第 5 节 |
| 业务规则与公式（库存/成本/资金/并发） | docs/REQUIREMENTS.md 第 6 节（A~F 六组） |
| 里程碑与验收标准 | docs/REQUIREMENTS.md 第 7 节 |
| 里程碑 GUI 验收清单（自检用） | docs/acceptance/M2.md、M3.md、M4.md |
| 技术栈/工程结构/API 协议/前后端约定/测试/部署 | 本文件第二部分（9.1~9.9） |
| 环境踩坑处置 | 本文件 9.9 |
| AntD 组件 API 存疑（历史参考，React 版已删除） | 官方 MCP（`npx -y @ant-design/cli mcp`）或 ant.design/llms-full.txt |
| Naive UI 组件 API/示例存疑 | 官方文档 naiveui.com（中文）；写不熟的组件先查再写，注意与 AntD 的 prop 名差异（allowClear→clearable、showSearch→filterable 等） |

### 用户直接约束（每次会话必守）

- **注释风格（2026-09-06 起）**：单行注释一律用 `//`，不用 `/** */`；不给导出加 `@deprecated` 标注（VSCode 会显示"已弃用"提示）——废弃/过渡语义靠文档与命名说明表达。
- **admin 账号密码归用户管理，AI 禁止修改**（2026-09-01 起当前密码为 `123456`，用户自设）。GUI 自检需要登录时直接用已知密码；若任何场景必须改密，测完立即改回原密码并明确告知用户。seed 里的初始密码 `admin123456` 仅在全新建库 seed 时生效，seed 后不要重设。
- **GUI 自检里的破坏性操作只碰自己刚建的临时数据**（2026-09-10 起，起因：验证批量删除时凭列表外观假设"墙壁开关"有库存会被跳过，实际它无流水无库存被真删）：删除/作废/批量状态类验证，目标一律是本次会话创建的临时记录；需要"被拦截/跳过"分支时先用接口核实目标数据的流水/库存状态，或改用接口级验证，禁止对既有业务数据做假设。

---

## 第二部分：开发约定全文（编码时严格遵守）

### 9.1 技术栈

- **前端（2026-09-06 从 React 迁移至 Vue）**：Vue 3.5（Composition API + `<script setup>` + TS strict）+ Naive UI 2.45 + Vite 8（`vue-tsc` 做模板类型检查）；服务端状态用 **TanStack Query v5 的官方 Vue 适配 `@tanstack/vue-query`**（约定与 React 版一致），全局轻状态（token/用户/权限）用 **Pinia**（persist 插件落 localStorage），路由 **Vue Router 5**（按页面懒加载），HTTP 用 **Axios** 统一封装；通用组合式能力（localStorage 持久化、防抖等）用 **@vueuse/core**，列表拖拽用 **vue-draggable-plus**（SortableJS 的 Vue3 封装，2026-09-18 自 EntryTable 面板拖拽引入）；数据表格用 **AG Grid Enterprise 36**（仅经 `components/ui/data-table` 二次封装使用，业务代码禁止直接 import `ag-grid-*`）；图标统一 **lucide-vue-next**（经 `components/ui/ui-icon/UiIcon.vue` 的 `<ui-icon name="..." />` 消费，图标注册表唯一出口）；**原子 CSS = Tailwind CSS 4.3**（2026-09-07 接入：`@tailwindcss/vite` 插件，CSS-first `@theme` 配置于入口 index.css，全量 px 体系 + preflight 基础 reset；全局自定义 class 已全量迁移为工具类，约定见 9.4）
- **后端**：NestJS 11 + Prisma 7 + PostgreSQL 17（**Node 24 LTS，本机已装 24.20.0**，monorepo 各包 `engines` 字段锁定 `>=24`）；参数校验 **zod**（schema 为 DTO 类型与校验规则的唯一事实源，自写全局 ZodValidationPipe 接入）
- **认证**：JWT（有效期 7 天，payload 含 userId/roleId/name）+ bcrypt 密码哈希
- **版本策略**：开工时锁定以上大版本（pnpm 依赖写死），v1 开发期间不主动升级大版本；选型原则 = 框架跟当前主流稳定版（API 模式不落伍），基础设施（数据库/ORM）取上一个大版本（生产验证最充分）；具体小版本以 `npm view <pkg> version` 实查为准
- **NestJS 12 评估备忘**：v12（2026 Q3 发布，全包 ESM 迁移 + Standard Schema + CLI 重构）刚出、生产验证不足，v1 不采用；待 12.x 沉淀约半年（≥12.3 且生态兼容报告稳定）或需要其特性时再评估升级

### 9.2 工程结构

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
    ├── prisma/              # schema.prisma + migrations + seed.ts（Prisma CLI 标准位置，勿放 src/）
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

### 9.3 API 与端到端类型安全

- **全 POST + RPC 风格路径**：所有请求统一 `POST /api/<模块>/<动作>`（如 `/api/product/list`、`/api/sale/execute-delivery`），参数一律放 body——内部系统无缓存/第三方对接需求，统一格式换取最低出错率；**防重复提交**：提交类按钮点击后立即 loading 置灰，关键单据由单号唯一约束兜底。**GET 例外清单（协议端点，非业务端点）：仅 `GET /api/health`**（探活需被 compose healthcheck/浏览器直开/运维 curl 天然消费）；任何新增业务端点（含只读查询）一律 POST，不设其他例外
- **响应协议**：
  - 成功：`HTTP 200 { code: 'OK', message: '', data }`
  - 业务失败：`HTTP 200 { code: '错误码常量', message: '可直接展示的中文', data: null, details? }`——**message 给人看（默认 toast），details 给程序用（分支/定位字段）**：`details` 可选，仅在需程序化处理时返回；`VALIDATION_FAILED`（zod 校验失败）统一 `details: [{ field, message }]`（与 zod issues 一一对应，前端映射进 AntD 表单定位字段）；其他错误码按需自定义 details 结构，需分支处理的在 api-contracts 可选声明 details schema（TS 类型默认宽泛，声明即收窄）
  - **401 / 403 / 500 保留真实状态码**（系统层错误不混入业务层）：401 未登录/token 过期 → 拦截器统一清登录态跳登录；403 无权限 → 统一提示；500 系统异常 → `{ code: 'SYSTEM_ERROR', message: '系统繁忙，请稍后重试' }`
  - **code 为常量字符串，按模块嵌套组织**：`ERR.AUTH.UNAUTHORIZED`、`ERR.PRODUCT.IN_USE` 这样的访问路径（IDE 按域补全），**叶子值保持扁平大写下划线**（`'AUTH_UNAUTHORIZED'`、`'PRODUCT_IN_USE'`——wire format / 日志 / grep 友好）；成功为 `'OK'`；定义于 api-contracts 并导出 `ErrorCode` 联合类型（递归压平叶子值），前端分支处理有完整类型提示（多数业务错误统一 message.error 即可，少数场景如库存不足、名称重复按 code 分支）
- **请求追踪**：后端全局中间件生成 requestId（短随机串），贯穿该请求全部日志并写入响应头 `X-Request-Id`；**响应体不加 requestId/path/timestamp**（响应体字段必须有前端消费方）；HTTP 500 的 toast 附带 requestId 后 8 位（如"系统繁忙，请稍后重试（编号 a1b2c3d4）"），报障时按编号检索日志
- **常量与枚举规范（防字面量漂移）**：一切跨端字符串常量（状态、模块名、动作名、错误码等）的**唯一事实源 = api-contracts**（constants.ts 等），前后端业务代码禁止散写字符串字面量；**封闭小集合**（如用户状态）在 DB 层用 Prisma enum 加约束，**开放增长集合**（如日志模块/动作，随里程碑扩充）DB 层用 varchar + 契约常量做类型层锁死；DB 存量数据映射回契约类型时用显式收窄（as LogModule 等）并给中文映射留 `?? 原值` 兜底
- **端到端类型安全（契约模式）**：`packages/api-contracts` 定义每个端点的 `{ path, body/query 的 zod schema, response 类型, 可能的业务错误码 }`，为前后端唯一事实源——后端 controller 消费同 schema 校验并按契约约束返回类型，前端类型化 apiClient 按契约推导入参/出参类型并对接 TanStack Query；schema 变更时前后端不一致处直接编译报错。**不用 tRPC**（需换/适配 NestJS，得不偿失）、**不用 OpenAPI codegen**（与 zod 双份定义）；dev 模式下 apiClient 对响应做 zod 运行时校验（后端违约即暴露），生产关闭
- **时间字段序列化**：API 时间字段由后端直接输出格式化字符串——datetime `YYYY-MM-DD HH:mm:ss`、date `YYYY-MM-DD`，前端纯展示、不解析不转换（彻底规避 Prisma ISO 序列化的时区错位）；输入同步接受 `YYYY-MM-DD` 字符串；契约 schema 中时间字段为 string + 格式校验
- **导出**：列表/报表导出由前端生成（xlsx 库，取当前筛选条件全量数据），单次导出上限 10000 条，超出提示缩窄条件
- **文件流接口**：Excel 导入的前端交互 = xlsx 库在浏览器端解析为 JSON rows 后走 JSON 契约上传（`POST /product/import`，前端预览行 + 后端逐行反馈成功/失败原因；模板下载同为前端 xlsx 生成）——**不走 multipart**（multipart 仅在需要服务端解析原始文件时才启用，v1 未用到）；下载/导出返回二进制流（`responseType: 'blob'`）不走 JSON 契约；文件流接口的业务错误仍是 JSON 响应体（code/message），前端按 content-type 区分处理
- **时区**：本项目仅服务东八区——数据库存本地时间（timestamp 无时区），全链路不做时区换算；业务日期（单据日期）与创建时间分离，允许补录
- **Prisma 约定**：schema 为表结构唯一事实源（与第 5 节一致）；开发用 `prisma migrate dev`，部署用 `prisma migrate deploy`；**外键一律 RESTRICT 不级联删除**（删除保护由应用层按规则 F2 校验）；复杂业务操作（出入库、冲正、退换货）必须包在 `$transaction` 中

### 9.4 前端约定

- **请求封装**：Axios 实例统一注入 `Authorization: Bearer <token>`（token 存 localStorage）、全部 POST + JSON body、timeout 统一 30s；响应拦截器按序处理——HTTP 401 → 清登录态跳登录页；403 → 提示无权限；500 → 提示系统繁忙；超时 → 提示"请求超时，请重试"；`code !== 'OK'` → 默认 `message.error(message)`（特殊错误码按契约联合类型分支处理）；成功返回 `data`
- **重试策略**：mutation（开单/改库存等写操作）**绝不自动重试**（防重复开单，防重靠按钮 loading + 单号唯一兜底）；query 自动重试 1 次
- **vue-query 约定**：queryKey 首位 = 模块名（如 `['product', 'list', params]`），响应式参数放 ref/computed 进 queryKey；写操作成功后按模块 invalidate（`invalidateQueries({ queryKey: ['product'] })`）；**错误 toast 由拦截器唯一弹出**，业务代码 catch 内不重复弹；列表 loading 统一由 isFetching 驱动 DataTable。**useQuery/useMutation 返回值一律在 setup 顶层解构**（`const { data, isFetching } = useQuery(...)`）——脚本内读 `.value`，模板内直接用；`enabled` 等响应式选项传 `computed(() => ...)`
- **路由守卫**：`router.beforeEach` 统一判 token（未登录跳 `/login`）；按权限码（见 5.7 矩阵）控制菜单显隐与页面可达，前端隐藏仅为体验，后端才是真校验
- **权限消费**：`usePermission()` composable（composables/use-permission.ts）——`has('code')` 判断权限码，按钮级（作废、库存调整入口）与列级（成本价、毛利列）显隐统一走它，不散写 `role === 'admin'` 判断
- **路由与 auth store**：路由树 = `/login` + 主布局嵌套路由（各模块页面懒加载）；pinia + persist 插件持久化 token/用户（localStorage key `butler-auth`）；路由守卫：无 token 跳登录、登录后按 `mustChangePassword` 引导改密
- **错误提示（唯一弹点）**：`api/toast.ts` 用 naive-ui `createDiscreteApi(['message','dialog'])` 创建组件树外实例——axios 拦截器统一弹 `toastError`，业务代码用 `toastSuccess/toastWarning/toastInfo`，可撤销的高频操作（如开单删行）用 `toastUndo(text, onUndo)`（文案 + 撤销按钮，替代打断节奏的确认框），作废/取消类确认弹窗统一 `confirmWithReason`（composables/confirm-with-reason.ts，原因必填）；不装 message/dialog Provider，组件内禁止直接 `useMessage()`
- **错误兜底**：AppErrorBoundary（onErrorCaptured）包裹路由树，组件异常显示 NResult 兜底错误页而非白屏
- **金额与日期展示**：金额统一 `money()`（utils/format，两位小数 + 千分位）；金额/数量**输入**一律 `MoneyInput`（字符串受控、出参恒为 string（空即 ''）；2026-09-20 生产化定稿：输入期净化——全角数字/千分位逗号/杂字符收敛为打字中间态并 nextTick 强制回写原生 input（DOM 与状态永不失同步），失焦归一——half-up 舍入→min/max 钳制→-0 归一，无数字中间态（`'-'`/`'.'`）归空串、全程不抛异常，聚焦全选（地址栏模式，2026-09-20 二次定稿：任何方式聚焦均全选以支持替换型直改——跳格/键盘/程序化 focus 在 focus 事件内选、鼠标/触屏点击在 mouseup 补选规避塌缩闪烁，仅"按下前不在本框且选区塌缩"才选；全选态内再点击才塌缩为光标定位，拖选/双击选词原生手势不受影响），非法 min/max 忽略钳制；纯逻辑在 `utils/money-input.ts`（MoneyInput 表单格与 EntryTable decimal 列共用同一套净化与归一，2026-09-21 自 money-input 组件目录归位 utils——框架无关纯函数按 9.46 落 utils、消除 EntryTable 跨组件深路径引用；组件本体上提 components/ui 根平铺）；**定位（2026-09-20 裁剪定稿）= 表单单格金额输入，开单/明细录入一律 EntryTable**——blur 事件外抛/clearable/inputProps 透传/dev 告警已删（均零消费方），focus() 句柄暂留（仅剩 sale/Edit AG Grid 键盘流在用，该页迁 EntryTable 后随删）；n-input-number 的 number 值违反 strict string 契约禁用）；前端金额计算一律经 `utils/money.ts`（2026-09-20 起为 @butler/money-core 的宽容展示适配层：Decimal 实例与折扣率常量唯一来源在内核，页面禁止散写金额算术，见 9.2）；**大写金额转换工具函数**（送货单打印用）；日期展示走 dayjs 工具，**日期选择器用 NDatePicker 的 `formatted-value` + `value-format="yyyy-MM-dd"`**——注意 naive 的格式 token 是 date-fns 风格（`yyyy-MM-dd` 小写），与 dayjs 的 `YYYY-MM-DD` 不同，写错不报错但值错
- **图表**：ECharts（vue-echarts + echarts/core 按需注册），仅用于仪表盘趋势图——按需注册用到的 chart/components/renderer
- **开单页键盘流**：搜索格回车 = 选中首个结果填充行 → 焦点跳数量框可直改，全程可不碰鼠标（高频页面键盘优先）；异步候选未高亮时的"回车选首条"兜底见 9.9 ⑭
- **表单**：naive NForm/NFormItem（`:model` + `:rules`，提交前 `formRef.validate()`，reject 即校验失败保持弹窗）；规则与后端 zod schema 保持一致（人肉对照，后端为准）；**明细行数组每行独立 `NFormItem :model="item" path="..."`**（替代 antd Form.List，见 purchase/Form.vue）
- **页签栏与 KeepAlive（2026-09-10）**：`components/layout/TabBar.vue` + `store/tabbar.ts`（localStorage key `butler-tabbar`，只持久化 tabs）。打开页面即建签（身份 = fullPath）、已开跳转、按签保活（KeepAlive include 随签增删）、可拖拽换位（首页钉首位）、右键卡片（关闭当前/其他/全部）。**"刷新当前页"按钮已移除（2026-09-20）**：数据新鲜度由 vue-query 层解决（写后按模块失效 + 默认 staleTime=0 下切回页签即重拉），状态复位走关签重开；`/redirect` 中转路由与 RedirectView、store.evict 一并拆除（隐藏页签的 `meta.hideTab` 保留，/dev 演示页仍在用）。**新增路由页两件套**：①路由 `name` 全局唯一（vue-router 同名会顶掉先注册的）+ `meta.title` 页签标题；②页面组件 `defineOptions({ name })` = 缓存钥匙，默认取路由 name，同一组件挂多条路由（如新增/编辑）时组件只用一个名、各路由用 `meta.cacheName` 指向它。缺 ② 页面可开但不保活。
- **组件复用**：列表页（搜索区 + 表格 + 分页）模式复用 CatalogPage 等通用件；所有打印/导出视图独立组件，不复用页面布局；**搜索框统一 `components/ui/SearchInput.vue` 的 `<search-input v-model:value>`**（**按钮形态为默认（2026-09-20 起）**：NInputGroup 无缝拼接主色"搜索"按钮，点击触发 `@search` 与回车等效——用于"草稿 + 按钮应用"制搜索页；**即输即搜 / 内联小搜索场景显式传 `:search-button="false"`** 退回放大镜图标形态（clearable × 在图标左侧）。宽度经 class/style 透传，防抖与 `@update:value="() => setPage(1)"` 翻页复位仍由页面接线），页面禁止再裸写搜索用 NInput
- **表格统一走 DataTable（2026-09-06 定稿并随框架迁移完成 Vue 版）**：所有屏幕端表格用 `components/ui/data-table` 的 `<data-table>`，业务代码禁止直接 import `ag-grid-*`。要点——①分页一律 naive NPagination（封装层内建；受控配置直接兼容 `usePagination` 的返回值；本地小数据集用 `{ mode: 'local', pageSize }` 客户端切片；AG Grid 内建分页强制关闭）；②主题由 naive `useThemeVars()` 经 Theming API 驱动（主色 #1677ff 系在 App.vue themeOverrides 对齐原版），文案统一中文，密度三档 `size`（small/middle/default）；③业务列 = `DataTableColumn<T>`（ColDef 透传），**排序/筛选默认关闭**——服务端分页下客户端排序只作用于当前页易误导，需排序的列显式开启并确认后端支持（无服务端分页的页面如资金余额可直接开）；④原生能力透传：全部事件与选项经 `gridOptions`（封装独占键被忽略），GridApi 经 `apiRef`（`useAgGridApi()` 返回 shallowRef，脚本内 `.value`）或 `@grid-ready` 暴露；⑤列宽持久化传 `persistenceKey`（已调宽列以持久化值为准，覆盖代码内 width，见 9.9 ⑯；widths 为 shallowRef，勿改回 ref）；⑥`flex h-full flex-col` 页根内自动占满剩余高度，Drawer/Modal 等无定高容器传 `:grid-options="{ domLayout: 'autoHeight' }"`；⑦**行内可编辑控件**（POS 开单、货到确认、盘点录入等）必须走带 refresh 契约的组件：展示格用 `cellRendererFn<T, V>((p) => h(...))`，金额/数量输入格用 `editableStringCell({...})`，POS 键盘流专用格见 pos-cells.ts 的 PosNumberCell/PosProductCell（**2026-09-18 Pos.vue 已迁移 EntryTable，pos-cells 仅剩 sale/Edit.vue 使用 PosNumberCell**）——均为 Options API `methods.refresh` 返回 true 保持 DOM（坑⑰的 Vue 等价物，函数式 renderer 会被销毁重建丢焦点）；⑧**打印视图保留原生 table 不迁移 AG Grid**（sale/print、sale/print-return、purchase/print、inventory/stocktake-print）——打印模板依赖精确分页与静态布局，打印页自有 CSS 用 `<component :is="'style'">{{ css }}</component>` 注入；⑨图标一律 `<app-icon name="..." :size="n" />`（注册表 components/ui/icons.ts，新图标先登记再使用，禁止直接 import lucide）。迁移样板：product/List.vue、fund/BalancePage.vue（行点击下钻+客户端排序）、sale/Pos.vue（2026-09-18 起生产接入 EntryTable，PosLineTable.vue 已删）、purchase/Form.vue（明细行表单）；⑩**开单/键入密集型表格不走 DataTable/AG Grid**（2026-09-15）——用独立封装 `components/ui/entry-table` 的 EntryTable：动态列 + 点击原位无边框输入（激活格主色描边）+ Enter/Tab 跳格（行尾跳下行首格，跳过只读列；**键盘回退 2026-09-21**：Shift+Tab 反向跳格——同行上一格 → 上一行末格，第 0 行行首无操作不 wrap 不续行；↑↓ 跨行同列导航——目标行该列锁定则沿方向跳过找最近可跳行、边界无操作不续行、候选开着或搜索在途时让给候选、不导航——单行 input 的 ↑↓ 本无光标语义属腾用；←→ 同行相邻格（2026-09-21 同日）——"向外走离开格子，向内走移动光标"：有选区（含激活即全选默认态）或无选区光标在对应边界则跳同行上一/下一格，中间不劫持（原生光标改字符），行首行尾无操作、候选开着或搜索在途归原生（编辑搜索词）；修饰键 Ctrl/Alt/Meta 一律不劫持归原生（Ctrl+A 全选等），Shift 例外（Shift+Tab 与选区语义），Ctrl+D 例外（复制上一行——空行 = 可见列原值为空或等于列 emptyDefault 基线（基线不算录入，空行常以折扣率 100 初始化），整行抄上一行，事件 copy-row-above 外抛消费方克隆：行内非列状态（productId 等）与行唯一键（key 等）只有消费方知道；抄入即同步撤下该行校验失败标记（整行被抄 = 旧标记失效，Object.assign 不触发单格 input 的撤下通道）；须在修饰键守卫前拦截，浏览器默认是收藏书签，2026-09-21）），组件存原始字符串、数字换算与合计由消费方负责；**decimal 列金额规则（2026-09-20）**：`inputMode: 'decimal'` 的列由组件接 MoneyInput 同源规则（`utils/money-input.ts` → @butler/money-core）——输入期净化（`sanitizeMoneyInput`：全角/千分位/杂字符收敛，IME 组合期跳过、合法态恒等零干扰，写回经 EntryRow 具体类型规避泛型只读索引 TS2862）；**退出激活时归一**（`use-active-cell.commitActive`：`normalizeMoneyBlurValue` half-up 补齐小数位 + ±decimal(12,2) 位宽钳制——敲 20 个 9 离格即变 9999999999.99，垃圾字符/`'12.'` 不再等到提交才被 zod 弹回；值有变化才写回并补触发一次 onChange，搜索入口格 restoreValue 回填优先不归一；列声明 `minimalDecimal: true` 走最简出口（数量/折扣率等计量语义：5 → 5、2.5 → 2.5、2.555 → 2.56；金额/单价列默认 canonical 12.5 → 12.50，POS 仅数量/折扣率声明））；后端 zod/服务端重算三道墙保持不变；浏览态千分位分组经列 format（`groupDigits`，utils/format：POS 单价/折后单价/金额列），编辑态一律裸值不分组（输入中实时分组需光标管理，复杂度与收益不成比例）；0 可疑的 decimal 列可声明 `warnZero: true`（POS 单价/折后单价/数量——数量 0 的行不进合计不随单提交，红字抓幽灵行）——浏览态数字为 0 染红字（0 合法但可疑：赠品 or 漏录价的确认提示；与校验失败红描边分属文本/描边两个通道共存不冲突，无状态值驱动、非 0 即消、编辑态与空白不标，2026-09-21；红字色 --et-error-text 比描边红深一档——文本通道要过 AA 4.5，原 --et-error 落在激活行浅蓝底上仅 4.4，2026-09-22）；**纯非法字符击键拒绝（2026-09-20）**：净化结果为空且击键非空（如全选后敲字母）→ 拒绝本次输入、恢复最近合法值（非法字符被吞，"本格只认数字"的标准反馈，已有值不会被打字误伤清空），显式删除到空不受影响，MoneyInput 同规则；**显式删空的离格落值 = 列声明 `emptyDefault`**（数量 `'1'`——最小有效购买量、与选品默认数量同构；单价/折后单价 `'0'`——赠品/免费语义；折扣率 `'100'`——无折扣、与 normRate 空值兜底同口径，落 `'0'` 经钳制 ≈ 白送事故，满折扣 100 浏览态降噪显示 —（纯显示糖、存储不变，2026-09-21）；数量落 1 顺带消灭 0 数量幽灵行的提交问题），编辑态 placeholder 灰字自动回退 emptyDefault 预览离格落点；MoneyInput 表单格不适用（表单空有业务语义：实收空 = 全额现结）。**自定义行 = 非库存商品销售（2026-09-20，REQUIREMENTS 3.3）**：从同行拿货不进货直接卖的货，手打名称/单位/数量/单价随单销售——`product_id` 可空 + 名称/单位快照列（sales_order_items 迁移），后端自定义行跳过出库/扣库存/成本快照（`SaleOutboundLine.productId` 可空，出库/冲正/作废循环过滤），契约 `SalesItemInputSchema` productId 可空 + name 必填（服务端校验）+ unit 可选；前端金额列/`filled`/`totalPreview` 口径 = `productId != null || 名称非空`（行内联动与提交均带 name/unit）；退换货不支持自定义行（ReturnCreateModal 按 productId 非空过滤，无库存可回滚）；毛利 v1 按 0 成本计（报表虚高，已标注口径）。演示页 /dev/entry-table（hideTab，URL 直达）。**文件布局（2026-09-17 拆分，2026-09-21 重构细化，行为不变）**：EntryTable.vue 只留装配 + 主表格模板与骨架样式；编辑态状态机 `use-active-cell.ts`（激活格快照/硬锁与重搜入口判定/按行跳格链 navColumnsOf；restoreValue 回填统一 restoreSnapshot、commitActive 归一统一提交出口）、候选状态机 `use-suggest.ts`（防抖竞态/pickJumpTo/定位钳制，定位样式计算独立为 computeSuggestStyle 纯函数，非响应式过程态留在闭包）、列宽 `use-column-width.ts`（拖拽 rAF 直写 col，持久化托管给 @vueuse/core useLocalStorage；序号列宽 IDX_COL_WIDTH 常量为 CSS `--et-idx-w` 单源、根元素内联绑定）、列配置 `use-column-settings.ts`（显隐 + 顺序，持久化同上）四个 composable（泛型两个显式传递 `<Row>`，行值写入统一经 `cell.ts` 的 writeCell——泛型索引只读 TS2862 的收口，对齐/宽度解析 alignClass/cssWidth 亦共享于此）；「配置展示列」面板拆为子组件 `ColumnSettingsPanel.vue`（显隐勾选 + 行拖拽调序 + 位置墙谓词 canDragTo 随面板；拖拽由 vue-draggable-plus/SortableJS 承担（2026-09-18，自研 use-panel-drag.ts 已删），数据面经 props（有序全列/隐藏集/默认态）与 emits（toggle/order/reset）对接 useColumnSettings）；候选下拉层为子组件 EntrySuggestLayer.vue（模板 + 全套 .entry-suggest* 样式，--et-* 变量经 DOM 继承跨组件生效；高亮滚动入列表自带）；对外 API（props/events/defineSuggest）不变。**2026-09-16 打磨定稿**：悬停描边与空格 placeholder 提示是纯 CSS（`:hover`），不切换元素、不进组件状态，span↔input 只在点击激活时切换；激活行品牌浅蓝底作行级锚点（--et-row-active-bg 接 --color-primary-bg，蓝=正在作业的行——焦点语义；行悬停中性灰 #f5f5f5 且经 :not(.is-row-active) 不作用于激活行（持续态 > 瞬态）——2026-09-22 互换旧值：旧序「蓝悬停 + 灰激活行」层级倒挂（瞬态信号强于持续焦点）、激活格自身恒白底；激活列表头底缘 2px 主色指示条覆盖该格 1px 灰底边（::after 绝对定位覆盖层、paint-only——border 换宽是布局属性会带动表头文字跳动；naive Tabs 页签式视觉，文字保持常规色——主色文字 3.9:1 过不了文本 AA、图形通道 3:1 即可，2026-09-22 由文字染色改底线），与行锚点构成十字定位（2026-09-21）；列宽走 `<colgroup>`、对齐走 `ta-*` class，td/th 不写内联样式；数量/金额列在列定义声明 `inputMode: 'decimal'`（触屏弹数字键盘）；`caption` prop 供读屏（sr-only）；消费方删行/换表时激活格按行对象身份自动失效（watchEffect），不会把值写进错位的行；主色/焦点浅蓝/高亮浅蓝（--et-highlight-bg：候选下拉键盘高亮与面板落位指示共用）经 index.css `@theme` 的 `--color-primary`/`--color-primary-bg` token 取色，行悬停中性灰与零值文本红（--et-error-text #b81e44 比描边红深一档——红字落在激活行浅蓝底上要过文本 AA 4.5，2026-09-22）为组件局部值。**失焦语义（2026-09-17）**：编辑态 blur 分两类——切浏览器标签/切窗口/最小化触发的窗口级失焦（`e.relatedTarget === null && !document.hasFocus()`，Chromium 切走时会给聚焦元素发 blur）**不退出编辑态、候选下拉保活**，回标签页时 Chromium 自动把焦点还原给输入框（不重跑 select 全选）；页面内真实移焦（点另一格/点空白处，hasFocus 仍真）照旧回归原样。**行级动态锁（2026-09-17）**：列声明 `lockedWhen(row)`，谓词为真的行上该格锁定——无 suggest 的格**硬锁**（点击不激活、不进跳格链，文字颜色与其他格一致不灰显——可发现性靠悬停：not-allowed 光标 + title「由档案带出，不可编辑」，2026-09-21），有 suggest 的格降级为**重搜入口**（仍可激活输入搜索，离开未选中即回填快照原值——快照存 ActiveCell.restoreValue，选中经 pickSuggest 换格时自然丢弃）；跳格链按行动态（`navColumnsOf(row)`，跨行落格取"下一行"的链首）。开单接线：编码/名称/品牌/规格/单位 `lockedWhen: (row) => row.productId != null`（产品规则见 REQUIREMENTS 3.3 明细行字段锁定）——绑定系统商品的行锁身份字段，散客自定义行（productId 空）全放开；换商品 = 点已绑定行名称格重搜，选中后身份+单价刷新、数量/折扣/备注保留。**列宽拖拽（2026-09-16）**：表头右缘 8px 手柄（Pointer Events + `setPointerCapture`，鼠标/触屏统一），拖拽期间 rAF 合帧**直写 `<col>` 宽度**（原生重排，tbody 零 DOM 变动、不进 Vue 状态），松手才提交进覆盖层（覆盖值 > 列定义 width）并按 `persistenceKey` 写 localStorage（`butler-entry-table-widths:<key>`）；增量由未定宽的弹性列吸收——**消费方应留一列不设 width（如备注）**，全定宽时表格总宽改为跟随列宽之和（横向滚动消化，避免浏览器按比例回弹）；**min-width = 各列定义宽之和（弹性/百分比列按 60px 下限；2026-09-18 修正语义）**：`table-layout:fixed + width:100%` 下表格恒等于容器宽，固定列合计超出容器时弹性列被挤没、内容被裁剪且表格自身不超宽出不了滚动条——min-width 撑开表格让容器正常出横向滚动；弹性列的当前渲染宽是 min-width 的**产物而非来源**，纳入即正反馈固化（重置缩不回、宽屏下小增量拖拽整表变宽而不被弹性列吸收），故只按定义/下限计、拖拽中的列取实时值；滚动容器 `.entry-table-wrap` 带 **`contain: inline-size`**——阻断表格 min-width 沿 flex 链（flex item `min-width:auto` 的自动最小尺寸）向上传染，否则页面根被撑到与表格同宽、滚动容器永不溢出（坑㉚）；`minWidth` 钳制（默认 60）、`resizable: false` 按列关闭、双击手柄重置、单击不落覆盖值；`column-width-change` 事件外抛（width=null 为重置）。**列显隐与排序配置（2026-09-18）**：序号列表头居中 `columns-3` 图标（替换 `#`；`showColumnSettings: false` 时回退显示 `#`）+ NPopover 面板（bottom-start）。**显隐**：勾选即时生效、至少保留一列（末列 checkbox 禁用）、`hideable:false` 恒显（面板中列出但禁用勾选）；**`defaultHidden` 列默认隐藏**（2026-09-18：首启与「重置」的展示集 = 定义顺序中未 defaultHidden 的列即默认集，持久化后以用户数据为准；重置按钮按 `isAtDefault` 禁用，演示页默认收起编码/品牌——与送货单打印明细对齐）；隐藏只是视图过滤——`visibleColumns`（有效顺序 × 可见集）贯穿既有 composable 与模板，正在编辑的列被勾掉即退出编辑态（候选下拉随激活态清空自行关闭），`pickJumpTo` 指向隐藏列走既有回落（下一可见可编辑格）。**排序**（2026-09-18 面板行拖拽改 **vue-draggable-plus/SortableJS**，自研 use-panel-drag.ts 删除——交互管件外包给成熟库，拖拽中 SortableJS 直接搬 DOM 做预览、不进 Vue 状态）：手柄发起（handle: '.drag-handle'），松手由封装先还原 DOM 再回写 v-model 数组；**提交必须用 `@update:model-value` 的事件负载**（不能在处理器里读 v-model 数组——它与赋值器同监听一个 emit，执行顺序不保证赋值先行，读到旧值等于空转）；**墙谓词必须走 `@move` 事件**（`:move` 属性会落成 Sortable 不认识的 options.move，等于没接），返回 false 阻止换位——canDragTo：起点→落点区间内有 `movable:false` 墙即拒（分段重排，保护录入主链：Enter 跳格链 = 可见列顺序）；`movable:false` 自身经 filter 禁拖（preventOnFilter:false 保住行内控件点击）；forceFallback+fallbackOnBody：触屏可拖、跟随指针的克隆挂 body——克隆拿不到面板子树 --et-* 变量（坑㉛），样式用字面量；animation:150；上下缘自动滚动由 SortableJS scroll 选项承担；松手才提交一次重排（拖拽期间表格不动）。**滚动条（2026-09-18 定稿，混合方案）**：主表格保留原生滚动、CSS 样式化（细条圆角+hover 显色，`@supports not selector(::-webkit-scrollbar)` 内走标准属性降级——Chrome 121+ 里标准属性出现会禁用 webkit 伪元素样式）；列设置面板换 n-scrollbar（标准用法：max-height 内联在根、行 flex/gap 内联在 draggable 根、rail 经 `:vertical-rail-style="{right:'-6px'}"` 画到列表右缘外——落进弹层内边距区不压行内容；naive 根默认 overflow:hidden 会裁外置 rail，须内联 overflow:visible；naive 渲染的 DOM 拿不到 scoped 属性，样式走 attrs/props，见坑㉞）。**持久化与事件**：独立 key `butler-entry-table-cols:<persistenceKey>`（与列宽 key 分离），格式 `{ order, hidden }`（2026-09-21 起不再兼容旧纯数组格式——残留旧格式按从未定制处理回默认集，业务数据无损；加载时净化已删列/恒显列/"可藏列全被藏"非法态；未排过序的列按定义顺序追加在后）；隐藏列的宽度覆盖值保留、重新显示原样恢复；外抛 `column-visibility-change` / `column-order-change`。入口放序号列而非表格右上角/滚动容器内：组件自有控件（配置入口 + 行操作 ⊕⊖）全归组件自有的序号列，不与业务列表头/拖拽手柄冲突；absolute 子元素放滚动容器里会随内容滚走，放根上则悬在末列头上盖字。**序号列横向冻结（2026-09-18）**：`th.idx`/`td.idx`/`tfoot td.idx` 三段 `position: sticky; left: 0`——表头段在吸顶上叠加冻结、合计段在吸底上叠加冻结（z-index 2 压过滚入其下的其余表头/合计格），表体段自声明 sticky 并铺白底遮住滚入其下的单元格；wrap 补 `scroll-padding-left: var(--et-idx-w)` 让横向 focus/scrollIntoView 避开冻结列；左外立线由冻结列自持 `border-left`（画在表格盒子上会随内容滚走，滚动后冻结列左缘秃线）。**行增删（2026-09-17 定稿，同日按用户反馈二次调整）**：组件**不设 `minRows`、无补位行**——初始行数由持有 rows 的页面自定（演示页 `INITIAL_ROWS` 常量）；组件只表达意图、不改 rows——末行末格 Enter/Tab 与行内加号 → `insert-row(index)`（加号 = 当前行**下方**插入），行内减号 → `delete-row(index)`；序号列 56px，悬停行时序号让位给 ⊕⊖ 圆形钮（加 = 主色、减 = 危险色 `--color-error` token，lucide `plus`/`minus` 白色线形）；（2026-09-22 桌面专用定稿：行操作与拖拽手柄的触屏命中区外扩、两处 touch-action 移除——18px 视觉钮即命中，鼠标精度足够；inputMode 字段保留，它是 decimal 金额规则的列标记而非仅触屏键盘提示、DOM 属性桌面惰性；Pointer Events 与面板 forceFallback 不动——前者是桌面正确 API，后者桌面吃到可样式化 ghost 的红利且 e2e 按其行为编写）；消费方在事件里同步 splice 后组件接管焦点（新行落首个可编辑列）；删行反馈走 `toastUndo`（撤销）不弹确认框，删空后补一空白行由消费方负责；删行快捷键已按用户要求移除。**合计行（2026-09-17）**：`totals`（列 key → 已格式化文本）+ `totalsLabel`（默认"合计"，落序号格）渲染**吸底 `<tfoot>`**，合计数字落在各自的列下、随列宽拖拽联动，合计行 36px 行高 + 15px/600 字重强化为表格底部视觉锚点（--et-totals-h 单源，行业惯例，2026-09-21）——不再在表格外另做汇总条（明细合计归表格，优惠/应收/实收等单据级金额归结算区）；合计行顶线用 `box-shadow: 0 -1px` 画（border-top 会与末行底边在流内叠成 2px）；滚动容器设 `scroll-padding-top/bottom = 行高`，focus/scrollIntoView 自动避开吸顶表头与吸底合计（续行聚焦的新行不会被盖住，实测行底恰贴合计顶边）。**开单页布局骨架（2026-09-17 定稿）**：单据头（客户/日期/单号）`flex-none` 固定 → EntryTable 外层 `flex-1 min-h-0` 占满剩余高度、**表格内部滚动**（可见行数 = (容器高 − 70) ÷ 34，随屏幕高度变化，行数超出即出滚动条）→ 结算栏（优惠/应收/实收/保存）`flex-none` 固定；**不做整页滚动**（结算栏不得被推出屏幕、续行不跳页，与 FormShell"内容区滚动 + 底栏固定"一致）；50~100 行不需要虚拟滚动；小屏兜底：表格区加 `min-h-[340px]`（≈8 行），空间不足时由 FormShell 内容区接管滚动，正常屏幕永不触发。**单元格候选补全（2026-09-17 定稿，同日二次调整）**：列定义 `suggest`（`defineSuggest<Item>({ search, render, itemKey, onPick, columns, minLength, debounce, width, emptyText })`）是**业务无关**的通用能力——下拉是**滚动容器内的绝对定位层**（坐标换算成内容坐标，随内容原生滚动——Teleport+fixed 层滚动时合成线程先滚、JS 后追会滞后覆盖页面，且被容器 overflow 裁剪结构上盖不到表格外，z-index 只需 2 压过吸顶表头/合计；前提 = wrap 声明 position:relative 作包含块——坑㊲，漏了则 scrollTop=0 时正常、一滚动整层错位且逃出裁剪），锚在激活格下缘、宽 ≥ 360、下方优先 + 高度钳制（2026-09-21 二次修订：一侧「可用」= 摆得下完整估算高度或至少表头+2 行——下方可用就在下方展开、放不下完整高度钳 maxHeight 内部滚动；仅上方可用才上翻；两侧都不够贴容器底兜底永不裁顶。上一版按完整高度做两侧判定，多候选+中部行会把正在输入的激活格整个盖住，POS 实测反馈「覆盖了单元格」）、窗口缩放重定位、结果到达后按候选数重算高度；键盘 ↑↓ 换高亮（高亮项浅蓝底 + 左缘 3px 主色竖条 + 文字加深一档——键盘流「回车选哪条」的确认感；加载态 spinner + 提示层预留 68px 减结果到达跳动、空态默认文案「无匹配，回车跳下一格」兼教键盘流，2026-09-21）、Enter/Tab 选中并落 `pickJumpTo` 指定格（未配置/配错 key/指向静态列 → 回落下一可编辑格，误配置优雅降级；商品候选配 'qty'：选中直落数量格直改——名称/规格/单位/价格已由 onPick 带出，逐格跳过纯属浪费回车）、Esc 先关列表再退出编辑、无匹配时 Enter 走普通跳格；防抖 200ms 与**竞态**（回车时防抖未到 → 立即搜并"到达即选首条"；请求在途 → 到达即选首条；旧响应按序号丢弃；焦点已离开发起格的响应丢弃）、候选项 `mousedown.prevent` 保住输入框焦点（坑㉘教训）；**下拉默认表格形式**：`columns`（key/title/width/align/render/secondary）渲染带吸顶表头的 mini 表格，列对齐依赖真实表格，不给 columns 则用 render 的列表形式；**长文本候选（2026-09-17 三修定稿、同日四修平权：不换行、不随内容伸缩宽度）**：列声明 `secondary`（副行文本）即折成**固定行高 48px 的两行主列**（主行 line-height 20 + 副行 line-height 18——两行同为 13px 主文字色常规字重（规格平权展示；曾用名称 600 加粗分层，按用户偏好改回纯平权）：电气元器件类店铺按规格型号选品，规格是区分性主键不是名称的注释；两行各自 `ellipsis`——td 的 text-overflow 只管自身行内内容，块级子行须自带；td `title` 兜底全文 `主行\n副行`），key 直取的纯文本列自动做**命中词高亮**（`entry-table/highlight.ts` 的 `splitKeywords/highlightText`：空白分词与搜索侧 AND 语义一致、大小写不敏感、多词区间合并，`.sg-hl` 主色加粗不铺底色），`render` 列一律自理（不高亮、不 title——数字列务必走 render，否则搜"00"会把 120.00 里的 00 染色）；下拉宽度 = max(单元格宽, 配置宽) 再钳进容器可视宽（下限不低于配置宽）；两行形态最大高 330（≈6 条），单行形态 240；主表格正文格 `.entry-text` 同样带 `title`（列宽拖拽+持久化可自救常驻看全）；候选内部节点由函数式组件 SuggestItemView 渲染、拿不到 scoped 属性，样式一律从 td `:deep()` 下选，且函数式组件须运行时声明 `props`（否则 item/column 按 attrs 序列化到 DOM）。**搜什么/怎么画/填什么在领域适配器**：`components/domain/product-suggest.ts` 的 `productSuggest({ price: 'salePrice' | 'purchasePrice' })` 走 productList（仅启用商品、服务端分词 AND，search_text 含编码/名称/别名/规格/品牌），下拉列 = 编码|商品（主行名称 + 副行规格）|品牌|单位|销售价|进货价|库存，总宽 800、商品列独占弹性 ≈ 314px——名称/规格是区分性信息，其余确认性信息定宽；**进货价列按 product.cost 权限整列显隐**（适配器内部 `usePermission()` 判定，故须在组件 setup 内调用；无权限总宽同步收 720——服务端本就给 null，留一列空白徒增疑惑），均价/最近进价等成本字段不进候选；`options.price` 只决定选中带出哪个价（销售/采购各取所需），两个价格列始终展示；选中写 productId/code/brand/name/spec/unit/price 并直落数量格（`pickJumpTo: 'qty'`），**数量默认 1**（onPick 仅空时填入，换商品不覆盖已录数量——REQUIREMENTS 3.3）；页面把它挂到商品名称列即可，销售/采购共用。搜索格**不要用 slot 列**（slot 列不在跳格链内、键盘流会撕成两半）。**生产接入（2026-09-18）：sale/Pos.vue 已迁移 EntryTable**——①数据流：消费方持有响应式行数组、组件 v-model 原位改值，**严禁不可变替换行对象**（行对象身份 = 激活格/编辑态归属，替换即打断编辑，use-sale-lines 已重写为原位变更）；②行内联动：列定义 `onChange(row, index)`（每次输入触发、row 已写入新值、IME 组合中不触发）——单价/折扣率改动 → 折后单价重算（normRate 钳 0.01–100）、折后单价直改抹零 → 反算折扣率；**勿在 onChange 里改写本格自身值**（与输入打架；decimal 列的净化/归一已由组件在输入期与退出激活时处理，归一有变化会补触发一次 onChange）；③选品 = productSuggest + onPicked 补充语义（档案售价 → 折扣基准、折后单价 = 档案价 × 保留折扣率——3.3 换商品规则：单价刷新、数量/折扣/备注保留；末行选品追加新空行）；④保存校验失败（VALIDATION_FAILED）按 details 的 `items.N.field` 映射 `focusCell` 定位首个非法格——**filled 过滤后的下标 ≠ 行下标**，须回查 lines 取真实行号；并经 `cellErrors` prop（key=`${行下标}:${列key}` → 错误信息）**标记全部非法格**——红描边压过悬停/激活态 + title 错误信息，格子收到有效输入即撤下、整行被 Ctrl+D 抄入即全清该行（Object.assign 不触发单格 input）、行增删全清（下标锚定防错位）、每次保存失败传新对象重标（2026-09-21）；⑤Ctrl+D 复制上一行 = copyLineAbove（use-sale-lines：原位 Object.assign 保行身份、key 行唯一键不抄）。合计走 totals tfoot；persistenceKey=sale-pos。**2026-09-19 版式定稿**：单据头（客户/日期/单号）上移、结算栏收银式（应收大字主视觉；赊账/部分收款即时提示挂应收差额与客户应收余额——receivableList 仅在"要挂应收且已选客户"时查询）、保存成功留在本页连续开单 + toastAction"打印送货单"入口，PRD 3.3 布局条款同步修订（不再有"左侧搜索区"，快捷键/常用商品明确不做）。演示页默认静态数据（含超长名称/规格与同名不同规格样本）+ 150ms 模拟延迟覆盖竞态，`?real=1` 走真实接口（需登录）
- **Tailwind CSS v4 使用约定（2026-09-07 接入；同日启用 preflight 并完成自定义 class 全量迁移）**：v4 无 tailwind.config.js，配置全在 `client/src/index.css` 入口——`@theme` 已覆盖 v4 默认主题全部 rem 族 token（间距/字号/圆角/断点/容器宽度，基准 1rem=16px），**全站工具类恒输出 px**、与 html font-size 解耦；**preflight 已启用**（border-box、margin/padding 清零、标题/列表/表格 reset；naive-ui 与 AG Grid 运行时样式未分层不受影响，全站行高 1.5 为有意变更）。项目样式分工——①index.css 只承载入口引入与 @theme，**禁止再写自定义业务 class**；②仅存的两处 CSS：data-table.css（AG Grid 内部 DOM 覆写，作用域 = 根节点 `data-table` 属性）与打印 CSS 字符串（@page/纸张语义）；③页面级布局约定：页根 = `flex h-full flex-col`（原 .fill-page），页标题 = `mb-[16px] text-xl font-semibold leading-[1.35] text-black/88`（原 .page-title）；表单型页面（内容滚动 + 固定操作栏）统一用 `components/shells/FormShell.vue`（默认内容内边距 20/20/32，底栏 `#footer` 插槽居中，main 布局不做全局滚动；**滚动条位移 `railInset` prop（2026-09-19）**：竖向 rail 相对容器右缘的 px 位移，经 naive `verticalRailStyle` 写 rail 行内 right（声明式 prop，坑㉞/㉖ 两不沾）；**正值 = 内缩进卡片，负值 = 向外悬挂进 main 右侧灰缝贴窗口缘**——悬挂有两个前提：MainLayout 的 main 已去 `overflow-hidden`（卡片外可绘制，圆角由自身背景呈现、已扫五大代表页零真实溢出），FormShell 根常开 `overflow: visible`（naive 默认 hidden 裁外置 rail，EntryTable 面板同款）并补 `min-h-0`（overflow visible 后 flex 自动最小高度复活，坑㉖）；缺省 0 = naive 默认贴边、存量页面零变化）；列表型页面统一走 `components/shells/ListShell.vue` 的分行插槽（2026-09-13 结构对齐智慧记 5 段式：#stat 汇总条 / #filter 筛选行 / #toolbar+`#toolbar-right` 工具行 / 默认=表格；配套 `components/ui/FilterBar.vue`（内含 SearchInput）与 `StatStrip.vue` 汇总条；采购/销售列表另有合计行（list 响应 totals）与"商品明细"双视图（item-summary 端点））。要点——④工具类位于 `@layer utilities`，优先级低于未分层样式（naive-ui 运行时注入、data-table.css、打印 CSS），被压住时用 important 后缀 `p-[16px]!`；⑤类扫描按 Vite 模块图自动进行，**禁止运行时拼接类名**（`mt-${n}` 扫不到、不生成），动态值用任意值语法 `w-[72px]`；⑥父级悬停驱动的显隐用 group/group-hover（分类树操作按钮 = NTree `:node-props` 加 `group` + `hidden group-hover:inline-flex`）；⑦新增 rem 族主题 token 时同步在 @theme 覆盖，维持 px 单一体系；⑧编辑器装 Tailwind CSS IntelliSense 扩展获得类名补全与悬停预览；⑨**间距一律显式像素任意值写法**（2026-09-13 定稿：`p-[16px]`/`gap-[8px]`/`mb-[16px]`，不用 `p-4`/`gap-2` 等 rem 刻度类；0 值定位类如 `top-0` 不受此限），存量已于当日全量迁移；⑩**品牌主色 token**（2026-09-16）：`@theme` 定义 `--color-primary: #1677ff` / `--color-primary-bg: #e6f4ff`（与 App.vue naive `themeOverrides.primaryColor` 同源，改主色两处同步），组件 CSS 取主色一律 `var(--color-primary)`，不再散写 `#1677ff`

### 9.45 模块内代码组织（2026-09-03 定稿；2026-09-05 补充实例）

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

### 9.46 前端页面组件拆分与目录编排（2026-09-09 定稿，随 category-panel 拆分确立；2026-09-10 补目录收拢规则；2026-09-15 全量改为 PascalCase 文件名 + 模板 kebab-case + 全组件 defineOptions 命名）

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
data-table/、entry-table/、PrintToolbar+print-paper-css.ts、line-items.ts 明细行原子、FilterBar、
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

### 9.5 后端约定

- 所有入参经 zod schema 校验（全局 ZodValidationPipe）：schema 同时是 DTO 的 TS 类型来源（z.infer）；校验失败返回 `code: 'VALIDATION_FAILED'` + `details: [{ field, message }]`（字段级，供前端表单定位）；**不用 class-validator**（维护长期停滞、嵌套校验依赖装饰器易静默失效）；前端 naive Form rules 与后端 schema 规则保持一致（双重校验）
- **库存扣减**：统一走库存服务，事务 + `SELECT ... FOR UPDATE` 行锁，杜绝并发负库存；所有库存变动必须产生 inventory_records 流水；**其他代码禁止直接写 inventories 表**（规则 B1）
- **成本计算**：移动加权平均，仅入库时重算（公式见规则 A3）；出库/退换按当时均价快照写入明细 cost_price（A4）
- **权限**：接口层角色 Guard 按权限码校验（不信任前端）；敏感字段（成本价、毛利、最近进价）按角色过滤输出
- **日志**：登录、作废、删除、修改已生效单据、库存调整、盘点确认、角色变更等关键操作写 operation_logs
- **模块依赖方向**：`sale / purchase / inventory → product → prisma`，跨模块只通过对方 service 调用、禁止循环依赖；common 不反向依赖任何 module（inventory 服务是库存唯一入口，规则 B1）
- **数据库入口（PrismaService）**：Prisma 7 经 driver adapter 连接（`@prisma/adapter-pg` + `pg`，连接串取自 ConfigService）；`PrismaModule` 为 `@Global()` 全局模块，PrismaService 是全系统唯一数据库入口，随优雅停机断连
- **认证体系**：`@nestjs/jwt` + `bcryptjs`（Windows 无原生编译风险）；JwtModule 有效期 7 天，payload 仅身份标识（userId/username/name/tokenVersion），**权限不入 payload**——`JwtAuthGuard` 每请求从 DB 实时读取（角色调整即时生效，DB 是权限唯一真相源）并校验 `tokenVersion`（改密/重置密码递增，旧 token 立即失效；改密响应换发新 token 由前端替换）；**手写 Guard 不用 passport**——`JwtAuthGuard`（全局，`@Public()` 豁免 login/health）+ `PermissionsGuard`（消费 `@RequirePermissions()` 元数据，用 Guard 注入的 DB 实时权限）；`@CurrentUser()` 取请求用户
- **登录限流**：内存限流（单实例够用），同 IP 15 分钟内最多 10 次失败尝试
- **竞态兜底（guardDb）**：Prisma 写操作一律包 `guardDb()`（见规则 B7）。当前各表均只有一个唯一索引，调用点传单一 unique message 即可；**升级触发点：当某表出现第二个唯一索引（首个将是商品表 barcode 唯一）时，须按 `e.meta.target` 解析冲突字段并细分 message**（guardDb.ts 注释已记此限制）
- **CORS 关闭**：dev 走 Vite 代理、prod 走 nginx 反代均为同源，不开 CORS
- **优雅停机**：`enableShutdownHooks()`，PrismaService `onModuleDestroy` 断开连接
- **日志**：统一 Logger 封装（继承 NestJS ConsoleLogger）注入 requestId context（AsyncLocalStorage 贯穿请求），禁止业务代码散用 console；关键操作照旧写 operation_logs
- **配置读取**：@nestjs/config 全局 ConfigModule 统一注入，业务代码禁止散读 process.env；configuration.ts 启动期 fail-fast 校验（JWT_SECRET ≥16 字符、DATABASE_URL 合法，缺失拒绝启动）；生产反代时设 TRUST_PROXY=true 使 req.ip 还原真实客户端（限流/日志依赖）
- **索引约定**：所有外键列建索引；大表组合索引——`inventory_records(product_id, created_at)`、`sales_orders(customer_id, sale_date)`、`purchase_orders(supplier_id, order_date)`、`payment_records(customer_id, biz_date)`、`payment_records(supplier_id, biz_date)`；products 的 search_text 不建索引（千级 LIKE 全表扫毫秒级）
- **系统初始化**（首次部署自动执行）：管理员账号 admin（首登强制改密）、管理员/店员两角色及权限矩阵、预置常用单位 14 个

### 9.6 测试约定

- **测试分层**：纯逻辑（均价公式、FIFO 分摊、单号生成、运费摊销、search_text 生成）= 不连库的单测；事务类（库存扣减并发、负库存拦截、冲正重入）= Docker 起 PostgreSQL 测试库的真实集成测试（`$transaction` 与行锁行为必须真库验证）
- **单元测试（Jest）**：必须覆盖四个核心服务——库存扣减（含并发与负库存拦截）、移动加权均价（含边界：结存为 0、退货）、FIFO 核销、冲正重入；改这些服务必须带测试
- **测试数据**：`prisma seed` 提供基础数据（预置单位、角色、示例商品/客户），测试库独立 seed，不污染开发库
- **全流程测试（M7）**：**Playwright** 浏览器自动化走真实业务闭环：建商品 → 采购入库 → 销售出库 → 退货换货 → 盘点 → 收付款 → 核对报表数字
- **组件回归护栏（2026-09-21）**：`e2e/entry-table.spec.ts` 经演示页 `/dev/entry-table` 自包含（mock 数据免后端、占位 auth 免登录），webServer 自动起独立 vite（5180+strictPort）——`pnpm e2e entry-table` 随时可独立跑，19 用例覆盖 decimal 净化吞键归一/suggest 竞态选中/pickJumpTo、锁定双形态与重搜回填/跳格链与行增删/键盘回退（Shift+Tab、↑↓、←→）与修饰键及搜索在途守卫/Ctrl+D 复制上一行（空行抄入、非空/首行拒绝、光标保持、抄入清标记）/面板勾选守卫重置/拖拽排序与列宽拖拽的持久化（localStorage 落盘 + reload 恢复）/候选层定位几何（下方展开、贴底兜底、滚动坐标系、下方优先钳高）/激活行指示与空态引导/校验失败标记（落格与 title、输入即消、增删全清）/表头列强调与满折扣降噪/零值警示（0 红字、非 0 即消、空白与非金额列不标）。两个编写坑：addInitScript 每次导航（含用例内 reload）都会重跑，勿在其中清理持久化键（会自毁用例中途落盘的数据——每 test 本就全新 context 无需清理）；SortableJS forceFallback 拖拽需分步 move 且每步留 ~40ms 间隔（零间隔瞬时序列不启动），负载下偶发不提交要带重试。full-flow.spec.ts 为 React 时代遗留待重写（antd 选择器 + zustand token 格式 + 5600 端口均已失效，当前不可运行）

### 9.7 部署约定

- **Docker Compose** 三服务：`postgres`（数据卷持久化）+ `server`（NestJS，`prisma migrate deploy` 后启动）+ `nginx`（托管 client 静态文件，`/api` 反代到 server）；对外仅暴露 80/443
- **环境变量**（.env，不进仓库）：`DATABASE_URL`、`JWT_SECRET`、`PORT`；dev/prod 各一份
- **备份**：宿主机 cron 每日 02:00 `pg_dump` 到备份目录，保留 30 天；恢复流程写进部署文档
- **首次上线 checklist（按序）**：`compose up`（含 PostgreSQL）→ `prisma migrate deploy` → 系统初始化（admin/角色/单位自动创建）→ Excel 导入商品与期初库存 → 修改 admin 密码 → 手动触发一次备份验证 cron 生效
- **开发库**：根目录 `docker-compose.dev.yml` —— postgres:17 容器（数据卷持久化、TZ=Asia/Shanghai、账号与 server/.env 的 DATABASE_URL 一致），`pnpm db:up` / `pnpm db:down` 管理
- **代码规范落地**：ESLint 9（flat config，typescript-eslint）+ Prettier 配置于根目录，各包 `lint` script 真实生效
- **网络形态**：公网部署 = 域名 + HTTPS（Let's Encrypt 或云商免费证书）；**纯店内局域网使用 = 内网 IP + 80 端口即可**（免域名免证书），但两种形态下 PostgreSQL 端口绝不对外暴露（仅容器内网互通）
- **打印部署**：打印电脑安装针打驱动 + 自定义纸张"送货单 241×140"；v1 仅销售单接针式打印机——浏览器打印实现（`@page` 自定义纸张 241mm×140mm、页边距 0），二联压感纸由打印机一次击打两层，软件无需感知联数；支持上下/左右偏移微调校准（设置存本地）；采购单导出 PDF/长图；其余单据打印 v1 不做。**多行分页（2026-09-17 定稿，待实施；产品规则见 REQUIREMENTS.md 3.3）**：分页在 JS 里按每页行数把明细切块，渲染多个 140mm 定高页块（`break-after: page`、`overflow: hidden`），**不依赖浏览器自动分页**（它不重复单据头、页脚漂移、一行会被切成两半）；尺寸全部用 mm、行高写死 6mm、`table-layout: fixed`、品名单行裁剪不换行（一行只能占一行，否则页面预算即崩）；每页行数与各区块 mm 高度集中声明并注明"总和 = 140"；偏移校准对每个页块统一生效，预览工具栏显示总页数；退换货凭证（PrintReturn.vue）同纸同逻辑，分页抽共用件。**针打坑**：连续纸页长由孔距决定，5.5″ 实为 139.7mm 而非 140mm，驱动自定义纸张长度与 `@page` 须用同一实测值——单页看不出的 0.3mm 多页连打会逐页累加（第 10 页偏 3mm），验收必须连打一张 50 行样单看末页页脚是否漂移

### 9.8 实施基线与顺序

**已完成的骨架基线**：三包 monorepo（契约预构建 / NestJS 11.2.3 / Vite 8 + React 19.2.8 + AntD 6.6.2）、统一响应协议与错误码嵌套常量、zod 校验管道、requestId 响应头、health 端到端验证通过、Prisma schema（users/roles）生成通过、NodeNext 模块解析。

**已批准的补充清单（按序执行）**：

| 档 | 项 | 内容 |
|---|---|---|
| A 阻塞 | A1 | 开发库：docker-compose.dev.yml + migrate 首跑 |
| A 阻塞 | A2 | PrismaService（driver adapter）全局模块 |
| A 阻塞 | A3 | seed.ts + tsx（角色矩阵 + admin 账号） |
| A 阻塞 | A4 | Auth 体系（登录/JWT/Guard/权限装饰器） |
| B 结构 | B4 | 权限码常量入契约 + usePermission hook |
| B 结构 | B1 | 路由树 + auth store + 登录页 + 主布局（菜单按权限过滤） |
| B 结构 | B2 | 错误提示桥（App message ↔ 拦截器） |
| B 结构 | B3 | requestId 贯穿日志（统一 Logger） |
| B 结构 | B5 | git 基线提交 |
| C 卫生 | C1~C5 | 关 CORS / 优雅停机 / 登录限流 / ESLint+Prettier 落地 / ErrorBoundary |

### 9.9 开发环境已知问题与处置（踩坑记录）

**① Vite dev server watch 状态损坏（已发生 2 次）**

- 症状：页面行为/内容与磁盘代码不一致（白屏、旧模块、旧文案）；HMR 日志声称已更新但 curl 模块 URL 返回旧转换产物；或进程直接崩溃（require MODULE_NOT_FOUND）
- 根因：Windows + 频繁批量文件变更（尤其是编辑风暴 + 契约包 dist 重建）后，Vite 的文件监听/模块图失效
- 处置：**发现"改了没生效"先重启对应 dev server**，再用 `curl http://localhost:5600/src/<文件>` 校验服务内容与磁盘一致后继续排查其他问题，避免误判为代码 bug 白耗时间
- 预防：契约包重建（dist 变更）后顺手重启 server（它 require 的是编译产物）；同规则适用于 client

**② Prisma 生成客户端后编辑器类型不识别**

- 症状：`prisma generate` 后 VSCode 仍报旧类型/找不到新模型字段
- 处置：重启 TS 语言服务（VSCode 命令面板 "Restart TS Server"）；编译层 `tsc --noEmit` 是准的，以它为准

**③ 契约包循环依赖（已发生 1 次，规则已写入 9.2）**

- 症状：server 启动即崩 `PageQuerySchema is not defined`（CJS 产物求值顺序错乱），ESM 下可能静默正常更具迷惑性
- 处置：公共构件下沉独立文件，子模块从具体文件导入；见 9.2 工程规则

**④ pnpm 安装脚本默认被拦**

- 症状：装依赖后 Prisma 引擎/esbuild 二进制缺失，构建或 generate 报错
- 处置：pnpm-workspace.yaml 的 `allowBuilds` 已白名单 `@prisma/engines / esbuild / prisma`；新增含安装脚本的依赖时同步补白名单

**⑤ git CRLF 警告**

- 提交时大量 "LF will be replaced by CRLF" 警告为 Windows 换行符提示，无害可忽略；如需消除可加 .gitattributes 统一 `* text=auto eol=lf`

**⑥ Windows 动态保留端口段导致端口 EACCES**

- 症状：dev server 启动即 `listen EACCES`（address ::1），netstat 却查不到占用；重启后换端口也连续撞墙
- 根因：Hyper-V/WSL 的动态端口保留段每次重启漂移，会随机吞掉一段端口（本次吞掉 5173~5400 段）
- 处置：`netsh interface ipv6 show excludedportrange protocol=tcp` 查保留段 → 选用段外端口（现固定 5600）；临时跑一次用 `pnpm exec vite --port <段外端口> --strictPort`

**⑦ Vite 预构建缓存陈旧导致契约新端点 undefined（已发生 1 次）**

- 症状：契约包新增端点后，前端页面调用报 TypeError（xxx is not defined / reading 'length'），页面崩溃或 mutation 静默失败；curl http://localhost:5600/src/... 服务内容与磁盘一致（易误判为组件 bug）
- 根因：workspace 包 @butler/api-contracts 走 Vite 预构建缓存（node_modules/.vite/deps），dist 重建后缓存不自动失效，浏览器拿到的还是旧版契约
- 处置：vite.config.ts 已设 optimizeDeps.exclude: ['@butler/api-contracts', '@butler/money-core'] 根治；若仍遇，删除 client/node_modules/.vite 后重启 dev server
- 教训：排查"新端点 undefined"先在页面内验证契约对象（import('/src/api/product.ts') 后打印 keys），而非怀疑组件代码

**⑧ zod v4 禁止对含 refinement 的 schema 做 omit/extend（已发生 1 次，server 启动即崩）**

- 症状：`pnpm typecheck` 全绿但 server 启动即崩：`.omit() cannot be used on object schemas containing refinements`
- 根因：zod v4 中 `.refine()` 返回的不是 ZodObject，对其调用 `.omit()/.extend()` 运行时抛错——类型层查不出来，只有真跑才暴露
- 处置：契约里把基础字段定义为不带 refine 的 Base schema，omit/extend 在 Base 上做，refine 统一追加在各最终 schema 上（见 product.ts 的 ProductSaveBaseSchema + minMaxRefine）
- 教训：契约新增带 refine 的 schema 后，必须实际启动一次 server 验证，不能只看 typecheck

**⑨ 本机 node 进程删除保护拦截 dev server 启动（已发生 2 次）**

- 症状：`pnpm dev` 时 nest start --watch / vite 启动失败，报 `[safe-delete][SAFE_DELETE_BULK_CONFIRM_REQUIRED]`（目标为 server/dist、node_modules/.vite 等构建产物目录）
- 根因：本机环境的 node 删除保护 shim（经 NODE_OPTIONS 注入）对一次删除超过阈值的目录要求确认，非交互环境下直接失败；dev 工具清自己的构建产物是正常行为，被误拦
- 处置：后台/脚本启动 dev server 时清空 NODE_OPTIONS（`NODE_OPTIONS= pnpm dev`）绕过 shim；**仅限启动 dev server 这类目标明确为构建产物的场景，任何面向用户数据的删除不得绕过**

**⑩ 共用响应 DTO 增删字段导致其他端点前端校验拒绝（已发生 1 次，2026-09-03）**

- 症状：销售单列表页空白无数据，接口直调（curl/PowerShell）返回正常
- 根因：给 `SalesOrderDtoSchema`（列表/详情共用）加了 `returnedQty` 字段后只补了详情端点，列表端点返回缺字段——dev 模式前端 zod 运行时校验对字段缺失直接拒绝整个响应
- 处置：其他端点返回补占位值；**教训：改动共用响应 Schema 的字段后，必须 grep 该 Schema 的全部引用端点逐一核对返回体**（`grep -rn "SalesOrderDtoSchema" packages/api-contracts/src`），不能只改一个
- 预防：共用 DTO 的可选聚合字段一律声明为 `.optional()` 或 `.default(占位)`，让缺失天然合法

**⑪ 报表/仪表盘时间窗口用 JS Date 参数导致"今日"变"昨日"（已发生 1 次，2026-09-04 修复）**

- 症状：仪表盘"今日销售额"显示的是昨天的数字；销售报表按日分组缺今天这一行；趋势图却正确
- 根因：`new Date('YYYY-MM-DDT00:00:00')`（东八区零点）作为参数传给 `$queryRaw`/Prisma filter 与 `@db.Date` 列比较时，经驱动序列化（UTC 往返）后日期部分退回一天——所有"今日/本月"窗口整体前移一天；白天使用时 `trend`（窗口宽 30 天）看不出，单日窗口全错。属存量 bug，金额 string 重构的 GUI 走查暴露
- 处置：报表时间窗口一律传 'YYYY-MM-DD' **字符串**参数并在 SQL 显式 `::date`/`::timestamp` 收口（report.service.ts 已全量改写），9.10「契约与前端边界」已沉淀为规则
- 教训：与日期列比较永远不用 Date 对象参数；涉及"今日"的数字要用 psql `GROUP BY sale_date` 交叉验证

**⑫ pnpm 11 供应链校验连不上 npmjs 导致 install/exec 无限卡死（已发生 1 次，2026-09-04）**

- 症状：`pnpm install` / `pnpm exec` 卡在 "Verifying lockfile against supply-chain policies (881 entries)..." 数十分钟无输出无 CPU；`--registry` 换镜像无效（该校验走独立配置）
- 根因：pnpm 11.24 对 lockfile 逐条做供应链策略校验，默认请求 registry.npmjs.org；本机网络到 npmjs 不通（ECONNREFUSED）时校验无限重试
- 处置：`pnpm config set registry https://registry.npmmirror.com --global` 后恢复（校验 2.6s 通过）；卡死的任务先 kill 再重跑
- 效验：install 秒级完成；后续如再遇卡死先查 `pnpm config get registry` 与 npmjs 连通性

**⑬ SQL 乘法聚合 scale 相加，裸 ::text 打爆 dec() 形态预检（已发生 1 次，2026-09-05）**

- 症状：销售报表/仪表盘对毛利可见角色必 500（日志 `MoneyError: 非法金额: 37.020000` 这类 6 位小数文本）
- 根因：Postgres numeric 乘法**小数位相加**——qty decimal(12,2) × cost_price decimal(12,4) 乘积 scale=6，`SUM(...)::text` 原样输出 6 位小数文本，被 `dec()` 契约同源形态预检（≤4 位）拒绝；纯函数单测测不到 raw SQL 链路
- 处置：乘法聚合一律 `ROUND(..., 2)` 收口再 `::text`（Postgres ROUND 半远离零，与 HALF_UP 同口径）；report-sql.test.ts 源码扫描哨兵兜底；9.6 集成测试落地后补真库用例

**⑭ AntD 6 AutoComplete + 异步选项：Enter 不选首条（M4 走查发现，2026-09-05 修复）**

- 症状：开单页商品搜索"输入回车选中首条"失效——下拉开着、首条可见，但 `aria-activedescendant=-1`（无激活项），Enter 无反应
- 根因：AntD 6 rc-select 的 `defaultActiveFirstOption` 只在下拉打开瞬间生效；远程搜索结果**后到**时选项数组被替换，激活项不会重置到首条——真实用户键盘流与自动化环境一致复现
- 处置：pos-line-table.tsx 在包裹 td 上加 `onKeyDown` 兜底——`aria-activedescendant` 为空或 -1 时显式 `pickProduct(options[0])`；有激活项时走原生路径不双重触发。今后凡"异步候选 + 回车选首条"的 AntD 6 选择器都要做同款兜底

**⑮ antd 6 表格内浮层被 ellipsis 列裁剪 + 列宽拖拽每帧全表重渲染（2026-09-05 修复）**

- 症状①：列宽拖拽的宽度气泡拖到 ellipsis 列（名称/规格等）时右半被相邻列"遮挡"；症状②：拖拽调列宽明显掉帧
- 根因①：`ellipsis: true` 列的 th 带 `.ant-table-cell-ellipsis`（`overflow: hidden`），渲染在 th 内部的浮层溢出到相邻列的部分被**裁掉**——是 overflow 裁剪不是层叠顺序问题，提 z-index 无效
- 根因②：拖拽宽度走 React state → 每帧 flattenColumns 身份变化 → rc-table immutable context 让全部表体行/单元格重渲染（含按钮/Tag 组件树）；且 measure 行（`.ant-table-measure-row`）的 ResizeObserver 在列宽变化后回调 setState 再触发一次全表渲染——每帧至少两次全表 render
- 处置（table-column-resize.tsx）：拖拽期间给所有列挂 `shouldCellUpdate`（记录未变即跳过 render()，拖拽结束自动摘除；页面自带的尊重原值）+ 指针移动 rAF 合帧；气泡 portal 到 body + position:fixed。实测 40 步拖拽帧间隔 p95=16.7ms（满帧）
- 教训：凡在 antd Table 内做"每帧改列宽"这类实时交互，必须同时压住两个渲染源（自身的 setState 与 measure 行 RO 反馈），`shouldCellUpdate`（记录不变跳过）+ rAF 合帧是标配组合；th 内浮层一律 portal 到 body

**⑯ AG Grid 新 columnDefs 会重置运行时列宽，持久化必须渲染期合并（2026-09-06，DataTable 落地时发现）**

- 症状：gridReady 时 `applyColumnState` 恢复的列宽，在任意一次父组件重渲染（TanStack Query refetch → 业务列数组重建）后被静默重置回列定义值；且重置本身触发 `columnResized(finished=true)` 事件，把重置后的宽度**回写 localStorage 污染持久化数据**（首次复验时 140 被打回 90 并落盘）
- 根因：AG Grid 应用新 columnDefs 时按列定义重建列状态，此前经 api/事件设置的运行时宽度不保留；"ready 时点一次性应用 + React 反复重建配置对象"天然冲突
- 处置（data-table/column-state.ts + data-table.tsx）：放弃 applyColumnState，改为**渲染期把持久化宽度合并进 colDefs**（内存 ref 在拖拽结束即时更新为合并基准，localStorage 防抖 300ms 做跨挂载持久层）——对列定义身份变化天然免疫，无回声事件
- 教训：AG Grid 中凡"运行时设置的状态 + React 每次渲染重建配置"组合，状态必须在配置对象生成时合入，不能依赖某个时点一次性注入；验证持久化链路要连跑"拖拽 → 落盘 → 刷新恢复 → 触发重渲染不回退"四步

**⑰ AG Grid 行内可编辑控件必须用类 renderer（refresh 返回 true），函数式 renderer 打字即丢焦点（2026-09-06）**

- 症状：把可编辑行表格（POS 开单）迁到 AG Grid 后，若用普通函数式 cellRenderer 渲染 InputNumber/AutoComplete，行内任意一格 onChange → patch → rowData 更新 → AG Grid 行刷新 → 函数组件被销毁重建 → **正在打字的输入框丢焦点**，每敲一个字符焦点就消失
- 根因：函数式 cellRenderer 无自定义 refresh，AG Grid 默认销毁重建；行刷新频率 = 每次受控输入（比想象中高得多）
- 处置（pos-line-table.tsx）：输入格用类组件实现 `ICellRenderer`，`refresh()` 返回 true 保持 DOM，仅在**未聚焦**时 forceUpdate 同步受控值（聚焦中 DOM 已是用户最新输入）；商品搜索格（非受控 AutoComplete）refresh 后原地 reconcile，不丢焦点不丢已输文本；qtyRefs 焦点跳转在 componentDidMount/unmount 注册注销。e2e 全流程 + 手工键盘流（回车选中→焦点跳数量→连续输入）双重验证
- 教训：AG Grid 里"常驻可编辑控件"与"编辑时才挂载的 cellEditor"是两种模式；前者必须接管 refresh 生命周期。凡渲染器内有焦点态的控件，先问"行刷新时它会不会被重建"

**⑱ Vite 编辑风暴后 ErrorBoundary 报"xxx is not defined"但源码无错（坑①的变体，2026-09-06）**

- 症状：批量重构 import（全站替换表格组件）后，页面白屏进 ErrorBoundary："Table is not defined"——但全仓 grep 无任何裸 `Table` 引用，typecheck 全绿
- 根因：仍是坑①的 Vite 模块图损坏；HMR 增量更新把新旧模块拼出不一致的依赖图，运行时缺标识符
- 处置：重启 client dev server 即愈（必要时删 node_modules/.vite）。**重构 import 之后页面报"xxx is not defined"而静态检查全绿 = 先重启 dev server，不要排查代码**

**⑲ vue-query 返回值必须 setup 顶层解构，脚本 `.value`、模板直用（2026-09-06，Vue 迁移定稿）**

- 症状（若违反）：模板把 Ref 对象渲染出来（页面显示 serialize 后的内容）或脚本里响应性丢失、列表不随分页刷新
- 根因：vue-query 返回对象各属性是 ref；在模板里经普通对象属性访问不会自动解包，随意保存中间变量容易踩混合形态
- 处置：**`const { data, isFetching } = useQuery(...)` 一律在 setup 顶层解构**；脚本内 `data.value`、模板内 `data`；响应式选项（enabled/queryKey 中的参数）传 `computed(() => ...)` 或 ref

**⑳ naive-ui 日期格式 token 是 date-fns 风格，与 dayjs 大小写不同（2026-09-06，Vue 迁移发现）**

- 症状：NDatePicker 存出的值格式不对（如 `YYYY-MM-DD` 原样字符串或日期错乱），且不报任何错
- 根因：naive 内部日期库是 date-fns，`value-format`/`formatted-value-format` 的 token 为 `yyyy-MM-dd`（年小写）；dayjs 是 `YYYY-MM-DD`（年大写）
- 处置：日期选择器统一 `:formatted-value` + `value-format="yyyy-MM-dd"`（字符串进出，配合 9.10 时间字符串契约）；业务侧展示格式化仍走 dayjs 工具，两套 token 不混用

**㉑ AG Grid Vue 行内可编辑控件必须 Options API `methods.refresh` 返回 true（2026-09-06，坑⑰的 Vue 等价物）**

- 症状：可编辑行表格（POS 开单等）里函数式 renderer 渲染的输入框，任意格 patch 触发行刷新后被销毁重建，打字丢焦点
- 根因：AG Grid 对无 refresh 的 cell renderer 一律销毁重建；Vue SFC `<script setup>` 组件的方法不在 options 上，AG Grid 包装层探测不到
- 处置：行内输入格一律用工厂产出的 Options API 组件——通用金额/数量格 `editableStringCell({ read, write, min, max, precision, width })`（components/ui/data-table/editable-string-cell.ts），POS 键盘流专用格 pos-cells.ts 的 PosNumberCell/PosProductCell（聚焦冻结受控值 + `methods.refresh` 返回 true）；展示格用 `cellRendererFn((p) => h(...))`（无状态，重建无感）。坑⑯ 的列宽合并逻辑照旧成立，且 widths 必须 `shallowRef`（ref(new Map) 的深层响应会让拖拽每帧重建 columnDefs）

**㉒ ZCode 内嵌浏览器（IAB）无法对 AG Grid 单元格做 locator 点击/键入（2026-09-06，冒烟工具限制）**

- 症状：Playwright locator 对 AG Grid 内 input 的 click/fill/type 全部 3s 超时（登录页普通输入框正常）；cua.type 对中文无效（IME 组合）
- 处置：GUI 冒烟用 URL 直跳 + `domSnapshot()` 验证渲染与数据；点击用 `cua.click` 坐标路径（配合截图定位）；POS 键盘流（回车选首条、行内打字）的自动化验证交给项目 Playwright（e2e/，跑真 Chromium），内嵌浏览器只做"页面可达 + 数据渲染"级冒烟
- 补充（2026-09-10）：内嵌浏览器标签页用久了渲染管线会卡死——症状是 `screenshot` 报 capture failed、naive 过渡动画停在 `*-enter-from` 类不结束、NSelect 虚拟列表 `.v-vl-visible-items` 为空（选项数已知但一项不渲染）。这是标签页问题不是代码问题，`tab.close()` 后 `tabs.new()` 重开即恢复；页面刚 `goto` 完立刻点 AG Grid 行复选框也常不生效，等表格稳定 1~2 秒再点
- 补充（2026-09-11）：AG Grid v36 默认开列虚拟化——视口外的列连表头单元格都不在 DOM，且 `.ag-center-cols-viewport/-container` 这些旧类名已不存在；DOM 断言某列存在/取值一律全局查 `.ag-cell[col-id="x"]`（行内定位用 `.closest('.ag-row')` 的 `row-index`），不要按表头文本列表判断"列没了"，也不要给 `.ag-header-viewport` 设 scrollLeft（表头跟随的是 `.ag-body-horizontal-scroll-viewport`）
- 补充（2026-09-17，EntryTable 走查）：内嵌浏览器对 EntryTable 单元格的 Playwright locator `click` 同样 3s 超时，走查一律用 `evaluate` 在页面内派发事件——`td.dispatchEvent(new MouseEvent('click', { bubbles: true }))` 激活、`input.value = …; input.dispatchEvent(new Event('input', { bubbles: true }))` 触发候选搜索、`KeyboardEvent('keydown', { key: 'Enter' })` 选中（演示页 `__entryBench` 同款路径，中文关键词也能进）；内嵌标签页里 setTimeout 可能被节流到 ≥1s，防抖/模拟延迟后的断言要多等一拍或以 DOM 出现为准。`screenshot` 偶发 `capture failed for guest`、或截出下拉一片空白/页面重影——DOM 查得到行数、行高、文本就是截图管线问题，等 1~2 秒重截即恢复。演示页这类不发任何请求的页面，GUI 走查不必登录：在 localStorage 写占位 `butler-auth`（`{ token: 任意, user: { id, username, name, role, permissions: [], mustChangePassword: false } }`）再 `goto`，纯前端路由守卫只判 token 存在（布局层不调 `/auth/me`）

**㉓ DataTable 表格 DOM 完整但视觉一片空白——ag-grid-vue3 没有 React 封装的默认挂载高度（2026-09-06，商品列表发现）**

- 症状：商品列表（及所有用 DataTable 的页面）表格区域空白，但 `domSnapshot()` 里表头/行/分页全在、数据正常；测量 `.ag-root-wrapper` 高度为 0——v33+ Theming API 布局里表头与行容器都是绝对定位内容，被 `overflow: hidden` 的零高度根节点整体裁掉
- 根因：主题 CSS `.ag-root-wrapper.ag-layout-normal { height: 100% }` 依赖挂载 div 有确定高度，内部无任何在流内容可撑开；**ag-grid-react 封装默认给自己的挂载 div `width:100%; height:100%`**（dist 内 useMemo style 可证），**ag-grid-vue3 无此默认行为**——Vue 版 DataTable 的 `<ag-grid-vue>` 不传样式则挂载 div 高度塌陷为 0，React 版同样的模板与 CSS 一直正常，纯封装层隐式差异
- 处置：DataTable.vue 模板给 `<ag-grid-vue>` 显式 `style="width: 100%; height: 100%"`（Vue 默认 inheritAttrs 透传到挂载 div；autoHeight 模式不受影响——100% 相对 auto 高度父级解析为内容高度，与 React 版行为一致）
- 教训：React → Vue 迁移封装层时，框架包的隐式行为（封装组件默认样式/默认 props）必须用"渲染产物对比"验证，不能只对照自家 CSS；AG Grid v33+ Theming API 的高度契约 = 必须有一条到挂载 div 的确定高度链

**㉔ 自定义表头菜单按钮显隐必须豁免 `.ag-has-menu-open`，否则菜单卡片"移上去就消失"（2026-09-06，商品列表发现）**

- 症状：点表头 ⋮ 按钮弹出列菜单后，鼠标从按钮移向菜单卡片，菜单立即销毁（`.ag-menu` 从 DOM 移除），无法点击任何菜单项
- 根因：data-table.css 为省表头宽度把未悬停的菜单按钮设为 `display:none`——鼠标离开按钮进入浮层后表头失去 `:hover`，按钮被隐藏；而 **AG Grid 弹层锚定在按钮元素上，按钮 `display:none` 时 AG Grid 立即销毁菜单**（事件探针实锤：鼠标不动、纯 JS 置 `display:none` 菜单 400ms 内消失；强制按钮 `display:block` 后问题不复现）。桌面端鼠标位移瞬间完成，"移上去就消失"是必现而非偶发
- 处置：显隐选择器补上状态类豁免——`.ag-header-cell-menu-button.ag-has-menu-open { display: block }`（`ag-has-menu-open` 是 AG Grid 加在"菜单打开中"按钮上的官方状态类，菜单关闭自动摘除，按钮恢复"未悬停即隐藏"）
- 教训：对 AG Grid 内部控件做 CSS 显隐/布局改造时，先查该元素是否被框架用作锚点/测量源（popup anchor、resize handle 等），显隐必须豁免框架状态类；"DOM 行为诡异"用事件探针（MutationObserver + capture 事件日志）比读源码猜快得多

**㉕ pnpm 全局代理失效导致所有 registry 请求 ECONNREFUSED（2026-09-07 发现）**

- 症状：`pnpm install` / `pnpm view` 对任何 registry（含 npmmirror）立即报 `ERR_PNPM_META_FETCH_FAIL ... ECONNREFUSED`（区别于坑⑫的"供应链校验无限卡死"）；浏览器 / Invoke-WebRequest 直连同源正常
- 根因：pnpm 11 全局配置文件（`pnpm config get globalconfig` → `C:\Users\<用户>\AppData\Local\pnpm\config\config.yaml`）写死 `proxy/httpsProxy: http://127.0.0.1:7890`（Clash 端口）——代理软件未启动时，pnpm 所有请求先撞本地代理即被拒，**即使目标源直连可达**；proxy 不在 ~/.npmrc、也不在 pnpm-workspace.yaml，排查时容易漏
- 处置：临时注释 config.yaml 的 proxy/httpsProxy 两行走直连（先备份），装完**立即原样恢复**并 `pnpm config get proxy` 复验；长期要么保持代理软件常开，要么与用户确认后移除该配置

**㉖ naive NScrollbar 滚动条画到容器外后滚动失效（2026-09-08 发现，side-nav 侧栏）**

- 症状：为把侧栏滚动条画到 100px 边界外给 `.n-scrollbar` 加 `overflow: visible` 后，侧栏不再滚动（`scrollHeight === clientHeight`），滚动条永久消失；且内容底部的菜单项被窗口裁掉
- 根因：flex 子项的 `min-height: auto` 只在 overflow 为 visible 时等于内容最小高度——`.n-scrollbar` 默认 `overflow: hidden`（隐式 min-height 0，能被 flex 正常压缩到 logo 之外的剩余空间）；改 visible 后最小高度回到内容高度，flex 不再收缩 → 容器与内容等高 → 无溢出 → 无滚动条
- 处置（SideNav.vue）：NScrollbar 上补 `flex-1 min-h-0` 显式约束在剩余空间；rail 外移用 Tailwind 任意变体设 CSS 变量 `[&_.n-scrollbar-rail--vertical--right]:[--n-scrollbar-rail-right-vertical-right:-6px]`（rail 定位/宽度全走 `--n-scrollbar-*` 变量，元素自身变量优先于从 wrapper 内联样式继承的值，无需 important；公开 NScrollbar 不声明 `verticalRailStyle` prop，传了只会落到 wrapper 的 HTML 属性上）
- 教训：改 flex 子项 overflow 时先想 flexbox 隐式最小尺寸（min-height: auto 只在 visible 时生效）；定制 naive 内部元素优先找它暴露的 CSS 变量而不是 hard-cover 类选择器

**㉗ naive 表单数值/数组字段的 `required` 规则必须显式 `type`，否则选了值仍报"请选择"（2026-09-09 发现，商品表单页）**

- 症状：下拉已选中（显示"瓶"、模型 `unitId = 1`），点保存却卡在校验，字段下红字"请选择单位"，无请求无 toast；`formRef.validate()` 拒绝项为 `{ field: 'unitId', fieldValue: 1 }`——值明明有
- 根因：async-validator 只对**纯 `{ required, message }`** 形态的规则走专用 required 校验器；规则一旦多出 `trigger` 等任何键，就落到默认 `type: 'string'` 校验器，`rule.type` 被补成 'string' 后对数字/数组值做类型检查失败，错误文案套用规则的 message，看起来像"没填"。node 直跑 async-validator 4.2.5 可稳定复现：`{required:true,message,trigger:'change'}` + 数值 → FAIL，去掉 trigger 或加 `type:'number'` → PASS
- 处置：数值 id 字段（单位/品牌/供应商/客户/商品/角色等下拉）规则写 `{ required: true, type: 'number', ... }`，级联路径（`number[]`）写 `type: 'array'`；本次已全站修正 11 处（product/purchase×3/fund/inventory×2/system）
- 教训：naive 表单里凡 v-model 不是字符串的字段，required 规则一律带 `type`；排查"选了却说没选"先用组件实例直接 `formItem.validate()` 看 `fieldValue`，比猜 v-model 快

**㉘ NSelect `#action` 插槽内自定义按钮/输入框：一点菜单就关、回车误选高亮项（2026-09-10 修复，商品表单品牌/单位下拉）**

- 症状：品牌/单位下拉底部"+ 新增品牌"一点，菜单立即关闭，输入框根本出不来；修好后又发现在新增输入框里回车，naive 会顺手 toggle 当前高亮选项、菜单不收起
- 根因（三层叠加，均在 naive 源码实锤）：①`Select.handleMenuMousedown` 对 `happensIn(e,'action')` 区域**故意不 preventDefault**（选项区才 prevent），所以点 action 区按钮时焦点原生移到按钮；②菜单根节点在 action 插槽后紧跟一个 `tabindex=0` 的 0×0 `FocusDetector`，`onFocus → onTabOut → closeMenu()`——聚焦中的按钮被 `v-if` 切换卸载后，Chromium 把焦点顺延给 DOM 里下一个可聚焦元素 = FocusDetector，菜单关闭；③菜单根节点 `onKeydown` 接 NSelect 的 `handleKeydown`，插槽内输入框的 Enter/方向键冒泡上去会被当成菜单键盘操作（有高亮项就 `handleToggle`）
- 处置（product/form/CreatableSelect.vue）：action 区所有按钮 `@mousedown.prevent`（click 照常，焦点全程不落到按钮）；新增输入框只用 `inputRef.focus()` 显式聚焦（去掉 `autofocus`，插入时自动聚焦的 relatedTarget 为 null 会撞 `handleTriggerBlur` 关菜单）；输入框卸载前先 `selectRef.focusInput()` 把焦点还给触发器文本框——**注意 filterable 下 `focus()` 只聚焦 wrapper 并重渲染输入框，焦点会被顺延到表单下一个控件，必须用 `focusInput()`**；action 内容外包一层 `@keydown.stop`，Enter/Escape 自行处理并跳过 `isComposing`；`watch(show)` 关闭即复位新增态
- 教训：往 naive 浮层（select-menu/popover）里塞可聚焦控件，先看它的 blur/focusout 守卫怎么判 `relatedTarget`、有没有 FocusDetector 之类的焦点哨兵，把每一次焦点转移写成显式调用，不让浏览器"焦点顺延"替你决定；插槽内的键盘事件默认会冒泡进组件自己的快捷键处理，要隔离

**㉙ EntryTable 悬停/激活切换 span ↔ input 时文字跳动（2026-09-16 修复）**

- 症状：鼠标移入/移出可编辑格，文字上下跳 1px；右对齐的数量/单价列更明显——悬停时文字从右侧跳到左侧，修了对齐后又整段"消失"
- 根因（三个独立问题叠加，均由截图像素级比对实锤）：①**`<input height:100%>` 的文字比同字体同行高的 span/div 低 1px**——Chrome 对输入框内部再做一次垂直居中，其像素吸附与普通块不同，且与 line-height 设成多少无关（22.4/33/34/normal 全部低 1px）；只有 `height:auto`（输入框高度 = 自身行盒，交给外层 flex 居中）才与 span 逐像素重合；②Chromium UA 样式给 `input/textarea/select/button` 写死 **`text-align: start`**，td 上的 `text-align:right` 不会被继承；③input 作 flex 子项的**自动最小宽度 = 固有宽度（size=20，约 170px）**，`flex:1` 在 100px 窄列里照样溢出 td 被 `overflow:hidden` 裁掉——文字左对齐时只表现为"往左跳"，右对齐后直接推出可视区
- 处置（entry-table/EntryTable.vue `.entry-input`）：去掉 `height:100%`、加 `min-width:0` 与 `text-align:inherit`；四态（普通/悬停/激活/退出）× 左右对齐两列的文字包围盒像素级一致。曾试过"行高 = 单元格内容高（33px）让两边都不经居中"——对 input 无效，已回退。同日后续打磨把悬停预览改为纯 CSS（不再悬停即换 input），span↔input 切换只剩点击激活一处
- 教训：span ↔ input 原位切换要做到零跳动，input 必须与文本节点是**同一种盒**（同行盒、同居中方式、同宽），不能指望 `height:100%` + 内部居中对齐；表单控件的 UA 样式（text-align/最小宽度/字体）不是继承的，逐项显式接管。验证"文字跳动"这类亚像素问题不要靠肉眼——用截图 + 深色像素包围盒比对（阈值 140，弱色文字 200，排除主色描边 `b > r+60`）

**㉚ EntryTable 拖宽列后表格不出横向滚动条、重置缩不回——min-width 沿 flex 链传染撑大滚动容器（2026-09-18 修复）**

- 症状：表头手柄把任一列拖宽到超出容器后，表格不出横向滚动条，超宽内容被最外层 `overflow:hidden` 静默裁掉；双击重置后表格也缩不回去；宽屏下刚拖一点整表就变宽（弹性列不吸收增量）
- 根因（两层叠加，DOM 逐级测量实锤）：①表格 min-width（8ad5130 引入）成为滚动容器 `.entry-table-wrap` 的内在宽度来源，沿"页面根 = main（row flex）的 flex item（`min-width:auto`，自动最小尺寸 = 内容 min-content）"链把整条 flex 链撑到与表格同宽——wrap 自己永远不比表格窄，`overflow:auto` 无从生效；演示页根节点缺全站页根宽度契约（`w-full`/`flex-1`，product List/ListShell/FormShell 都有）时必现。②`minColumnWidth` 对弹性列取"当前渲染宽"回灌进 min-width 形成正反馈：渲染宽本身是被 min-width 撑出来的产物，再喂回去就把撑大的宽度固化（重置失效）
- 处置：滚动容器加 **`contain: inline-size`**（行向尺寸包含，内在宽度按"无内容"计，不再向祖先传染；附带 layout containment 不影响容器内 absolute 定位的候选下拉，wrap 本就 `position:relative`）；min-width 语义改为"各列定义宽之和，弹性/百分比列按 60px 下限，仅拖拽中的列取实时值"（无回路、幂等）；演示页根节点补 `w-full`
- 教训：给 `overflow:auto` 滚动容器的内容设 min-width 时，必须确认容器的内在宽度不参与祖先布局——flex item 的自动最小尺寸会把内容宽度一路传染到布局根，链上任一环 `min-width:0`（或容器 `contain: inline-size`）可断；阻断点选在组件自身而非要求每个消费方记得补 `min-w-0`。min-width 这类"下界"计算只允许引用声明值（列定义宽/覆盖值/常量下限），禁止引用会被它自己影响的测量值（渲染宽）——下界算式引用输出即正反馈

**㉛ NPopover teleport 浮层拿不到组件根上的 CSS 变量 + var() 引用拼错变量名，同症"静默透明"（2026-09-18 发现，EntryTable 配置面板）**

- 症状：面板里引用 `var(--et-*)` 的样式全部静默降级——分隔线显示为黑色（border-color 落到 currentColor）、拖拽高亮底色透明（背景消失）、悬停变色失效；全程无报错、typecheck/lint 全绿
- 根因（两层叠加）：①CSS 自定义属性沿 **DOM 树**继承、与组件树无关——NPopover 内容 teleport 到 body，面板子树不在组件根（`.entry-table-root`）之内，根上声明的 `--et-*` 全部不可见；旧实现的主色插入线 `background: var(--et-primary)`（无 fallback）因此一直是透明的，此前无人发现。②新加的拖拽高亮写了 `var(--et-primary-bg)`，而组件当时声明的浅主色 token 是 `--et-row-hover`（该变量 2026-09-22 起更名 `--et-highlight-bg`——主表行悬停换中性灰新语义，浅蓝高亮语义归新名）——拼错变量名与 teleport 断链是同一种表现（guaranteed-invalid → initial 值）
- 处置：变量声明选择器写成 `.entry-table-root, .col-settings-panel` 两根共享（面板内容是本组件模板节点，teleport 后仍带 scoped 属性，规则与变量都生效）；浮层内引用优先给字面量 fallback（`var(--color-primary, #1677ff)` 形态）
- 教训：往 teleport 类组件（popover/modal/drawer 浮层）里写样式，先问"这个 DOM 节点的祖先链上有没有变量声明者"，没有就把声明提升/共享到浮层根节点；排查"颜色没生效"先 `getComputedStyle(el).getPropertyValue('--var')` 看 computed 值、再 dump `document.styleSheets` 里解析后的 rule cssText，比反复改样式猜快

**㉜ SortableJS 拖拽的合成事件 GUI 测试要点（2026-09-18，EntryTable 面板拖拽迁移回归时踩）**

- 症状：合成 PointerEvent 驱动 SortableJS 拖拽"怎么都不重排/不提交"，白费三轮排查（组件本身是好的）
- 三个非直觉点：①fallback 模式的落点处理（_onDrop）绑在 **mouseup** 上而非 pointerup——合成收尾必须 pointerup+mouseup **成对**发（真实浏览器里两者天然成对，合成环境不会）；②重排判定靠 **setInterval(50ms) 轮询 `_emulateDragOver()`**（内部 elementFromPoint 找落点），内嵌浏览器后台标签的定时器被节流到 ≥1s（坑㉒的深层形态），测试要等 ≥1.5s 或手动调一次 `_emulateDragOver()`（实例挂在容器的 `Sortable+时间戳` expando 属性上）；③跟随指针的 ghost/follower 要等 rAF 调度的 `_dragStarted` 之后才创建，pointerdown 后同帧断言必然为空
- 另：被拖行的坐标必须在滚动容器的**可视区**内——折叠区里的行真实事件与合成事件都打不到（elementFromPoint 返回的是盖在上面的其他元素），先 `scrollTop=0` 或 `scrollIntoView`
- 排查利器：给实例 options 的 onUpdate/onEnd/onSort/onMove 包一层计数日志，一次拖拽立刻看出断在哪一环

**㉝ Vue 函数 ref 的卸载回调（null）按 DOM 序可能晚于新元素挂载——单例引用登记必须带属主守卫（2026-09-18 修复，EntryTable 跳格丢焦点）**

- 症状：数量列拖到商品名称前面后，候选选中商品跳到数量格：格激活了但 input 无焦点无全选（`?.focus()` 静默失败，无任何报错）；数量在名称后面时一切正常——典型方向性 bug
- 根因：单例 input 靠函数 ref 登记引用（`focusActive` 在 nextTick 后 focus+select）。跳格时旧格 input 的卸载与新格 input 的挂载在同一次 patch，**按 DOM 序执行**：向行首方向跳 = 新格先挂载（ref(el) 登记）、旧格后卸载（ref(null) 无条件覆盖），nextTick 后引用已是 null；向行尾方向跳时卸载在前，掩盖了问题
- 处置：ref 回调带属主（行下标 + 列 key），只有属主 === 当前激活格时才允许登记/清除（激活态变化总是先于渲染发生——setActive/clearActive 先改 activeCell 再触发 patch，属主比对即可与 patch 顺序彻底解耦）；activeCell 为 null 时无条件清空防陈旧引用
- 教训：同一次更新里"一卸一挂"的单例 ref，卸载回调的 null 不能无条件覆盖登记；凡 `ref?.focus()` 这类可选链静默失败都没有痕迹，方向性 bug（向后正常、向前坏）优先怀疑与 DOM 序相关的执行顺序

**㉞ naive 组件渲染的 DOM 拿不到 scoped 属性——scoped 规则与 :deep 全部失效，class 却在（2026-09-18 发现，EntryTable 面板换 n-scrollbar）**

- 症状：给 `<n-scrollbar class="col-settings-list">` 写 scoped 规则（含 `:deep(.n-scrollbar-rail--*)`），max-height/rail 偏移全部无效（元素 computed 还是 naive 默认值），但 `querySelector('.col-settings-list')` 找得到元素、class 也在——规则没命中
- 根因：class/style 是 attrs，经 fallthrough 落到 naive 渲染的根元素；而 **scoped CSS 依赖的 data-v scopeId 不走 attrs**，naive 公开 Scrollbar → 内部 Scrollbar 的双层组件封装（内部 `inheritAttrs: false` + 自定义渲染链）不透传 scopeId，元素上没有 data-v 属性，`.xxx[data-v]` / `:deep` 编译产物全部不命中。普通 Vue 组件（如 vue-draggable-plus）单层封装，scopeId 正常穿透，别混为一谈
- 处置：对 naive 渲染的 DOM，样式一律 ①attrs 内联（`style="..."` 落根，优先级最高）或 ②声明式 props（`content-style` / `vertical-rail-style` / `horizontal-rail-style` 等，内部组件显式声明并合并进对应元素的 style）；需要伪元素/伪类（hover 等）时就地写全局样式块并挂自有标记类。另注意 naive 滚动条根默认 `overflow: hidden`（会裁掉负偏移的外置 rail）与 `height: 100%`（依赖父级定高）
- 教训：判断 scoped 规则是否命中，先看目标元素身上有没有 data-v 属性——teleport 与组件封装链都会让 scopeId 断链；"class 在但样式不生效"= 规则没命中，不是优先级问题

**㉟ EntryTable 接入后"页面崩了"：单据头/结算区消失、表格不满宽——消费方页根没给高度/宽度链（2026-09-19 发现，sale/Pos.vue）**

- 症状：开单页只渲染出标题 + 自然高度的表格（一两行 + 合计行），表格下大片空白，结算卡整个不见；表格右侧出现裁断的列。无任何报错、ErrorBoundary 不触发（树是完整挂载的）
- 根因：MainLayout 的 `<main>` 是**定高的 row-flex + overflow-hidden**，页组件根是它的 flex 子项——①根 div 没接 `h-full` 却被 align-items:stretch 拉到全高，EntryTable 根是 `height:100%`（表头吸顶/合计吸底依赖），撑满后被推出的兄弟节点（结算卡）被 overflow:hidden 裁掉，那片"空白"就是表格滚动容器的白底；②没接 `w-full` 时 row-flex 子项按内容收缩，wrap 又有 `contain: inline-size`（内在宽度按无内容计，坑㉚），表格宽没有任何来源。旧 AG Grid 版表格是自然高度组件，同样的页根侥幸能看，换 EntryTable 即崩——**组件隐式高度契约迁移时必须逐个核对消费页布局**
- 处置：按 9.4 开单页布局骨架重写页根——`flex h-full w-full flex-col`（上限宽 `max-w-[1180px]`），标题 `flex-none` → 表格区 `min-h-[340px] flex-1`（表格内部滚动）→ 结算卡 `flex-none`；`min-h-[340px]`（≈8 行）兼作小屏兜底，页根 `overflow-y-auto` 在高度不足时整体滚动、正常屏幕不触发
- 教训：EntryTable（及一切 `height:100%` 链的封装表格）对宿主有两条隐式要求——**一条到挂载点的确定高度链**（坑㉓同源）与**显式的宽度来源**（w-full；contain:inline-size 之后组件不再自发撑开）。消费页必须照 9.4 骨架三段式接线，"表格区一个组件裸放在页根里"就是崩溃配方

**㊱ 大小写漂移：磁盘文件名 / git 索引 / import 串三者大小写不一致，NTFS 上蒙混、vue-tsc 模块图一变即爆 TS1261（2026-09-20 发现，sale/pos.vue）**

- 症状：移动组件目录这类"与路由页无关"的重构后，vue-tsc 突然报 `TS1261: Already included file name '.../sale/Pos.vue' differs from '.../sale/pos.vue' only in casing`——报错点在 router，看起来和改动毫无关系
- 根因：Windows NTFS 大小写不敏感 + git `core.ignorecase` 不检测大小写改名，磁盘改名/新写 import 串时大小写可以悄悄漂移（本例：磁盘与索引都是 `pos.vue` 小写，router 里写的是 `Pos.vue` 大写）；Vite 解析同样不敏感所以 dev/build 全绿。vue-tsc 对同一文件"import 串 casing"与"include glob 磁盘 casing"两次收录，模块图解析顺序一变即撞
- 处置：import 串以**磁盘实际文件名**为准逐字修正（`@/pages/sale/pos.vue`）；全仓排查用 `Get-ChildItem` 磁盘名 vs `git ls-files` 索引名 vs router/导入串三方比对
- 教训：①大小写敏感环境（Linux CI/构建机）下这类漂移是直接 Module not found，Windows 开发机上 typecheck 绿 ≠ 可部署，重大重构后值得跑一次 WSL/Linux 侧 typecheck；②git 检测不到大小写改名，盘上改名必须 `git mv` 显式做（2026-09-15 PascalCase 迁移漏掉了这层，存量 `edit.vue/list.vue/print.vue/return.vue` 索引小写、磁盘大写的漂移仍在，待统一时一次性收口）

**㊲ 滚动容器内的绝对定位层滚动后整体错位 scrollTop、溢出不被裁剪、不随内容滚动（2026-09-21 发现，EntryTable 候选下拉）**

- 症状：候选下拉在表格滚动后位置整体偏移一个 scrollTop（判定说上翻/下方展开、画出来却在别处），层底溢出滚动容器可视区不被裁剪（盖到表格外区域或被页面层容器裁掉），滚动表格时层钉死原地不跟随输入格；scrollTop=0 时一切正常——所有不滚动的走查与 e2e 全绿掩盖了它（d67c421 对同症状修的是上翻判定数学，没修中，真根因在此）
- 根因：层是 `.entry-table-wrap`（overflow:auto）内的 `position:absolute`，但 wrap 没声明 `position:relative`——绝对定位的包含块取"最近的 positioned 祖先"，实际落在外层 `.entry-table-root`（relative）上。use-suggest 的 top/left 按"视口坐标 + 滚动量"的内容坐标计算，这套数学以包含块 = 滚动容器为前提；包含块在外时内容坐标被按根坐标解释（差值恰为 scrollTop/scrollLeft），且 CSS 规则上包含块在滚动容器之外的 abs 后代不参与该容器的滚动与裁剪
- 处置：`.entry-table-wrap` 补 `position: relative`（一行修复；Playwright 探针实证三项全部归位——滚动态锚定格底/层不出容器/随内容滚动跟随）；e2e 补 scrollTop>0 的滚动几何用例守住
- 教训：①滚动容器内挂绝对定位层，容器必须自证 `position:relative`——"DOM 上在容器里" ≠ "坐标系上在容器里"；②浮层几何的 e2e 断言必须含滚动场景，scrollTop=0 时内容坐标与视口坐标重合，任何包含块错误都测不出来


---

## 9.10 钱相关设计（金额/成本/余额——2026-09-02 定稿，M3 起；2026-09-04 string 模式定稿；2026-09-05 strict string 定稿）

> 目标：钱的正确性不依赖"写代码时小心"，靠**结构保证 + 主动校验**。

### 五条底线

1. **十进制运算，全程无浮点；wire 恒为字符串（2026-09-04 string 模式；2026-09-05 strict string）**——钱的算术只发生在服务端 decimal.js（Prisma 的 Decimal 即其封装，经 `common/utils/money.ts` 使用）。API 传输层金额/数量**一律 canonical 十进制文本**（两位小数固定 `"12.30"`、成本四位 `"1.2345"`），JS number 只允许出现在两处：FIFO/分摊的整数分内部域（值恒为 2^53 内精确整数）与前端展示终点（ECharts 等经 `moneyToNumber` 转换）。
2. **计算收口**——所有金额算术只存在于 `server/src/common/utils/money.ts`（add/sub/mul/div/round/allocate/applyDiscountRate/lineAmount），业务代码禁止散写 `qty * price`；业务侧传入 string/Decimal，**禁止** `Number(decimal)` 后再算术。前端算术收口 `client/src/utils/money.ts`（同口径），页面禁止散写 `Math.round(v * 100) / 100`。
3. **舍入策略显式且唯一**——四舍五入（half-up）；行金额 = 数量 × 单价后**立即 round2**，单据总额 = 各行金额相加；同一链路绝不混用"先舍入再求和"与"先求和再舍入"。成本/均价中间值保留 4 位（round4），落库前舍入到字段位宽。
4. **余额零存储，流水即真相**——应付/应收余额、单据付款状态一律实时推导（规则 E1/E5）；冗余字段（payment_status、paid_amount）只是推导结果缓存，永远可用流水重算校验。
5. **每笔钱可对账**——恒等式随时可验，不一致即 bug 停手排查（见"对账防线"）。

### string 模式 wire 格式（2026-09-04 定稿）

- **canonical 形态**：金额/数量 = `^-?\d+\.\d{2}$` 固定两位（成本 `^-?\d+\.\d{4}$` 固定四位），拒绝 `"12"`/`"-0.00"`/科学计数；正负号语义由字段选择（期初余额/盘点差异/毛利用带符号工厂）。
- **输入输出均 strict string（2026-09-06 收紧）**：请求体输入工厂（`moneySchema/signedMoneySchema/quantitySchema`）只接受字符串文本（1~2 位小数均可），**number 一律拒绝不归一**——2026-09-04 起的 number 容差归一（normalizeMoneyInput）是前端 stringMode 迁移期的过渡设计，前端全量 stringMode + Excel 导入文本归一落地后移除（容差留着会掩盖前端漏改）；响应体 DTO 工厂（`moneyDtoSchema/signedMoneyDtoSchema/quantityDtoSchema/costDtoSchema`）只接受 canonical 文本**绝不归一**——两侧任何一处漏改在 dev 运行时校验立即暴露。
- **值域护栏纯字符串实现**：正则已锁形态，上限比较 ⟺ 去前导零后整数部分位数 ≤ 上限整数位数（10 位整数最大即 9999999999.99），**契约包零浮点**（2026-09-06 strict string 后输入侧不再有 number 归一层，normalizeMoneyInput 已删除）。
- **折扣率例外**：比率是计算参数非计量值，wire 保持 number；**FIFO 例外**：fund-fifo 整数分核销是内部实现不经 wire。
- **序列化唯一出口**：server money.ts 的 `moneyText/qtyText/costText`（= round2/round4 后 toFixed）；响应组装禁止散写 `Number(x)`/`toFixed(x)`——改共用 DTO 字段后必须 grep 该 DTO 全部引用端点逐一核对（已知坑⑩）。

### money.ts 防御契约（2026-09-02 二次评审补强）

- **MoneyError 领域错误**：所有函数对非法输入 fail-fast 抛 `MoneyError`（错误码即契约 `ERR.MONEY` 叶子值 `MONEY_INVALID`/`MONEY_OUT_OF_RANGE`），绝不产出 NaN/Infinity/超位宽值；**全局异常过滤器统一承接**（MoneyError → HTTP 200 + 对应 ERR.MONEY 码，2026-09-05 落地于 GlobalExceptionFilter，服务层无需散写 try/catch），避免泛化 500。
- **Decimal.clone 隔离配置**：`Decimal.clone({ precision: 50, rounding: HALF_UP })`，不用全局 `Decimal.set`（会污染进程内其他 decimal.js 使用方）；precision 50 保证中间乘除不被静默舍入。
- **-0 归一**：所有输出出口统一归一，杜绝 `"-0"` 落库/外显。
- **值域护栏**：`round2` 出口按 DB 位宽封顶（decimal(12,2) 上限 9999999999.99）、`round4` 按 decimal(12,4) 上限 999999.9999，超限抛 `MONEY_OUT_OF_RANGE`；护栏同时保证 decimal.js toString 永不输出指数形式（decimal.js 对 ≥1e21 输出 `1e+21`）。
- **number 全域禁入（2026-09-05 strict string 定稿）**：`DecInput = string | Decimal`（Prisma decimal 读取值经 `Decimal.isDecimal` 跨实例识别放行），运行时收到 number 一律 MoneyError fail-fast，杜绝双精度尾数污染半入边界——此前"number 经 toString 进 Decimal"的容差通道已移除。折扣率的 rate 入参是唯一保留的 number 形参（计算参数非金额，见下）。`dec()` 对 string 先过契约同源形态预检（`isMoneyTextShape`，最宽按成本 4 位小数，拒绝 "1e3"/"+5"/".5"/超 4 位小数等非人类可读形态），值域仍由出口 guard2/guard4 按字段位宽把关。
- **整数分换算（2026-09-04 新增；2026-09-05 收口为唯一 number 出口）**：`toCents`/`fromCents` 是全模块**唯一** number 边界，供 FIFO 核销整数精确比较/累加——先 round2 归一再乘 100，decimal(12,2) 分值 ≤1e12 在 2^53 内恒精确，超安全整数抛错；核销引擎（fund-fifo.ts）**入参 DecInput、出口一律整数分**（allocateFifo 返回分值 Map、derivePaymentStatus 收分值），转元文本由调用方 `moneyText(fromCents(cents))` 完成，禁用 epsilon 比较。
- **wire 文本出口（2026-09-04 string 模式新增）**：`moneyText`/`qtyText`（canonical 两位）/`costText`（canonical 四位）是响应组装唯一出口，含 -0 归一与值域护栏；契约 DTO 工厂按此形态强校验。`neg(v)` 供 changeStock 等 DecInput 入参取负（禁止 `-qty` 数字化）。`MAX_MONEY_2/4` 上限常量唯一来源 = 契约包（canonical 文本），server 侧 `new Decimal` 直接消费。

### 折扣率与行金额（M4 开单口径，2026-09-02 确认需求）

- **折扣率为百分比语义**：`80 = 8 折`、`100 = 无折扣`，合法范围 0.01–100（免费与负折扣不合法）；rate 是 number，money.ts 内部经 `String(rate)` 精确计算。
- **唯一取整点在折扣价**：`折扣价 = round2(单价 × 折扣率 / 100)`（`applyDiscountRate`）；**行金额 = round2(折扣价 × 数量)**（`lineAmount`，数量支持两位小数如 0.5kg）。（原"最低售价拦截"条目随该功能 2026-09-12 移除而删除）

### 分摊算法（最大余数法）

运费摊销（A6）、FIFO 核销（E5）、后续优惠分摊统一走 money.ts 的 `allocate`：按比例取理论值（高位小数）→ 全部向下取到分 → 尾差按小数部分降序逐份 +1 分。**保证 Σ分摊 ≡ 被分摊总额，一分不差**；仅接受非负总额，负数场景显式报错。典型守恒用例：100 元分 3 份 = 33.34/33.33/33.33。

**内部实现 = BigInt 精确整数分（2026-09-05）**：权重统一 ×10^k（k = 最大小数位，≤30）升为 BigInt 整数，理论份额 `W_i×T/S` 的整除商与余数直接给出 floor 与"小数部分"，零 number、零 precision 近似；权重受 guard2 位宽约束（金额/数量量纲），两者共同保证升整零舍入，余数恒在 `[0, n)` 并有断言兜底。

### 余额与核销（推导层，零存储）

- 余额公式见规则 E1，全部由流水实时求和；改单/改付款/删付款不存在"余额忘了更新"这类 bug 面。
- FIFO 推导 = 该往来方单据按业务日期+id 升序排队，收付款流水按时间正序逐张冲抵 → 单据已付金额与付款状态；多付自然溢出为负余额（预付）。推导逻辑收口 fund 模块单一函数；每次收付款增/改/删后**重算该往来方全部单据状态**并刷新冗余字段，与收付款写入同一事务。
- **重算并发串行化（2026-09-04 重构）**：`recalcCustomerOrders`/`recalcSupplierOrders` 入口先 `SELECT ... FOR UPDATE` 锁 customers/suppliers 行，"读快照 → 算 → 写"全程串行，杜绝 READ COMMITTED 下并发事务用陈旧快照覆盖 paid_amount/payment_status。
- **现结流水关联 = 结构化列（2026-09-04 重构）**：`payment_records.settle_order_no` 绑定销售单号（部分唯一索引兜底重复现结），删除/识别一律按该列精确匹配；remark 同文本仅作展示，禁止再用 remark 前缀做关联识别。
- 千级单据内存推导毫秒级，不做优化。

### 事务与并发

- 钱+库存写操作单事务（B1/B6），事务内顺序固定：锁库存行 → 改库存 → 写流水 → 写/改单据 → 刷新冗余金额字段。
- 编辑已生效单据先过乐观锁（B3），"单据已被他人修改"优先于一切金额计算。
- 余额是推导值，天然无并发写冲突，不锁余额。

### 对账防线（主动校验）

对账能力（M3 起管理端点，M5 补全；上线后每日定时跑并写日志）校验三组恒等式；**只读 SQL 版已落地 `server/scripts/money-reconcile.sql`（2026-09-04）**，psql 直跑，三组差异必须全为 0 行：

1. 库存 = Σ该商品全部流水（A1）
2. 往来余额 = 期初 ± Σ相关流水（E1）
3. 单据已付金额 = FIFO 推导值（冗余字段未被漏刷；散客现结单无流水、开单即收清，不在校验范围）

任一不满足返回差异清单。冗余字段与流水推导的偏差会被主动暴露，而非悄悄给出错误报表。

### 契约与前端边界

- 契约包金额/数量校验统一走 `money.ts`（契约包金额模块：常量 + 纯字符串谓词 + schema 工厂三合一，与 server 侧 `common/utils/money.ts` 计算内核成对）（输入 `moneySchema`/`signedMoneySchema`/`quantitySchema`，响应 DTO `moneyDtoSchema`/`signedMoneyDtoSchema`/`quantityDtoSchema`/`costDtoSchema`，2026-09-04 string 模式定稿）：形态用正则锁死、值域纯字符串位数判断，附 DB 位宽护栏；各模块禁止再散写 `z.number()` 金额字段或 `multipleOf(0.01)`。**形态/值域规则单一事实源（2026-09-05 消双轨）**：`isMoneyTextShape`/`isMoneyTextInRange`/`isCanonicalMoneyText` 纯字符串谓词导出自契约包，schema refine 与 server `dec()` 形态预检共用同一实现，两层规则不可能漂移。**折扣率保持 number**（`discountRateSchema`，禁止复用 normalizeMoneyInput——number 会被归一成文本被 z.number() 拒绝）；折扣率范围常量 `MIN/MAX_DISCOUNT_RATE` 唯一来源亦为契约包，schema 校验与 server `applyDiscountRate` 共用。
- **域命名空间收拢评估后回退（2026-09-06）**：曾试验把 Money/Page/BizDate 收拢为命名空间对象（旧具名导出双轨过渡），同日回退——money 契约面已定稿、单人开发消费面小、包内约 200 处旧名调用点迁移无实质收益，双轨并存反而制造"同一事物两种写法"的歧义；**公共校验面维持扁平具名导出即为约定**（与 `ERR`/`xxxContracts` 对象聚合的既有分工：领域契约用对象、公共校验物用具名导出）。未来若契约消费面显著扩大（多端/多人）再评估。
- 前端金额预览统一走 `client/src/utils/money.ts`（decimal.js，与服务端 half-up 同口径的 `moneyText/lineAmountText/sumText/subText/discountPriceText/discountRateOf/cmpMoney/isNegMoney`），保证"预览 = 落库"；金额输入组件 InputNumber 一律 `stringMode`（min/max 用字符串字面量，AntD 泛型按 value 推导）；金额比较只用 `cmpMoney`，禁止文本直接 `<` 比较（字典序会错）或 `Number()` 后算术；`moneyToNumber` 仅限图表等展示终点。计算结果不提交，落库仍以服务端为准。
- 大写金额转换（送货单打印，M4）收口 client/src/utils/capital.ts，输入 canonical 文本、按字符串位取角分，与展示共用同一舍入口径。
- **报表/仪表盘时间窗口禁止 JS Date 参数**：与 @db.Date/timestamp 列比较一律传 'YYYY-MM-DD' 字符串并在 SQL 显式 `::date`/`::timestamp` 收口——东八区零点的 Date 经驱动 UTC 序列化后日期退回一天，"今日"会静默变成"昨日"（2026-09-04 已修复，见已知坑⑪）。
- **raw SQL 文本出口纪律（2026-09-05，已知坑⑬）**：`::text` 输出直接喂 money 链路的，乘法聚合一律 `ROUND(..., 2)` 收口——Postgres numeric 乘法 scale 相加（12,2 × 12,4 = 6 位小数），裸文本会被 `dec()` 形态预检拒绝；Postgres `ROUND(numeric)` 半远离零与 HALF_UP 同口径。report-sql.test.ts 以源码扫描兜底，集成测试落地后由真库用例接管。

### 落地节奏与测试

- M3 开工前：money.ts + 契约两位小数校验 + 单测（**已落地**，2026-09-02）。
- 单测必含尾差用例：摊销除不尽、核销额小于首张单、多付转预付、冲正重入后重推导；money.ts 与 FIFO 推导属"改必须带测试"核心服务。

