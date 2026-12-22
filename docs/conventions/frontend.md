# 前端约定（请求 / 状态 / 表单 / 表格 / Tailwind token）

> 本文件合并原 frontend.md 与 tailwind.md；前端通用约定与设计 token 唯一登记。
>
> 2026-12-13：新前端 `client/` 重置重建。token 体系（§B）与壳层（页签栏/导航/品牌页）已在 `client/` 落地——§B 即现行实现；§A 所列通用组件层中**表格家族已迁移**（`client/src/components/ui/table/`：DataTable + EntryTable，canonical = 组件目录 README.md），其余（SearchInput/ModalForm 等）尚未迁移，其 `client/src/*` 路径读作 `legacy-client/src/*`；页签栏机制见「页签栏与 KeepAlive」段（已随 `client/` 落地，该段 canonical）。

## A. 前端通用约定（原 frontend.md）


> 只放"前端通用、不看就出错"的横切约定。领域 canonical 各归其位，此处只留指针：
> 表格 → `client/src/components/ui/table/README.md`（DataTable/EntryTable canonical；legacy 双形态 README 仅为历史参考）；样式/token → `frontend.md`；
> 金额口径 → `backend.md`；结构分层 → `structure.md`；表格类踩坑 → `../archive/pitfalls.md`。

### 请求层

- **请求封装**：Axios 实例统一注入 `Authorization: Bearer <token>`（token 存 localStorage）、全部 POST + JSON body、timeout 30s；成功响应直接解出 `data`。落地件 `api/client.ts`。
- **响应拦截器（按序）**：HTTP 401 → 清登录态跳登录页；403 → 提示无权限；500 → 提示系统繁忙；超时 → 提示"请求超时，请重试"；`code !== 'OK'` → 默认 `message.error(message)`（特殊错误码按契约联合类型分支处理）。落地件 `api/client.ts`。
- **重试策略**：mutation（开单/改库存等写操作）**绝不自动重试**——防重复开单，防重靠按钮 loading + 单号唯一兜底；query 自动重试 1 次。落地件 `api/query-client.ts`。

### 状态层（vue-query）

- **queryKey**：首位 = 模块名（如 `['product', 'list', params]`），响应式参数放 ref/computed 进 queryKey；写操作成功后按模块 invalidate（`invalidateQueries({ queryKey: ['product'] })`）。落地件 `api/query-client.ts`。
- **返回值一律在 setup 顶层解构**：`const { data, isFetching } = useQuery(...)`——脚本读 `.value`、模板直接用；响应式选项（如 `enabled`）传 `computed(() => ...)`。v5 返回普通对象 + 自定义 ref，嵌套取 `query.data` 拿到的是 ref 壳（表格静默空表），详见 `../archive/pitfalls.md` 63/⑲。
- **loading**：列表 loading 统一由 `isFetching` 驱动 DataTable。

### 路由与会话

- **路由守卫**：`router.beforeEach` 统一判 token（未登录跳 `/login`），仅此一项——**没有权限拦截**（2026-11-02 起系统无权限码，登录即达全部页面）。落地件 `router/index.ts`。
- **不要复活权限判断**：不存在 `usePermission()`，别写 `role === 'admin'` 或按钮级/列级显隐；确需"这操作危险"的表达走二次确认（Popconfirm）与审计，不走权限。
- **路由树与 auth store**：`/login` + 主布局嵌套路由（各模块懒加载）；pinia + persist 持久化 token/用户（localStorage key `butler-auth`）。

### 提示与兜底

- **错误提示唯一弹点**：`api/toast.ts` 用 naive-ui `createDiscreteApi(['message','dialog','notification'])` 建组件树外实例——axios 拦截器统一弹 `toastError`，业务代码用 `toastSuccess/toastWarning/toastInfo`；可撤销的高频操作（如开单删行）用 `toastUndo(text, onUndo)`（替代打断节奏的确认框）；作废/取消类确认统一 `confirmWithReason`（`composables/confirm-with-reason.ts`，原因必填）。**不装 message/dialog Provider，组件内禁止直接 `useMessage()`**。
- **失败呈现可交给调用方（2026-11-03）**：默认 toast；某个失败要用弹窗/内联呈现时（如商品建档的唯一键冲突），在**请求发出前**把 `presentFailure(err) => boolean` 传给请求（`api/failure.ts` 的 `FailurePresenter`）：返回 `true` = 已呈现（拦截器不再 toast），返回 `false` 或自己抛错 = 回落 toast。为什么必须提前：toast 是响应到达那一 tick 就弹的，业务 `catch` 里才决定「我要弹窗」已经晚了。不变式：`client.ts` 只有一个 `toastError` 出口（`notifyFailure`），新增失败分支必须走它，不许自己弹。
- **`SYSTEM_UNAVAILABLE` 自动重试一次，其余失败不重试（2026-11-03）**：连接池排队超时是**业务开始之前**的失败（一条 SQL 都没发出去、占位行没写），所以 `api/client.ts` 见到该码会在 `min(details.retryAfterMs, 1200ms)` 后自动重发一次，第二次失败才走失败呈现（`presentFailure` / toast）；等待上限与「只试一次」两个常量在 `api/retry.ts`（`unavailableRetryWait`）。**`SYSTEM_REQUEST_TIMEOUT`（预算耗尽 / 语句被取消）绝不能自动重试**——业务可能已经写了半截，重试就是一次重复提交。判断标准是「业务有没有开始」，不是「错误码好不好看」。
- **错误兜底分三层，别在第四处重复**：
  1. 渲染期白屏 → `components/layout/AppErrorBoundary.vue`（`onErrorCaptured`）显示 NResult 错误页；
  2. 其余运行时异常（生命周期、事件处理器、定时器、原生监听器）→ `main.ts` 接线 `app.config.errorHandler` + `window.unhandledrejection` + `window.error`，统一进 `utils/global-errors.ts`（落结构化日志 + 弹一句 `GENERIC_ERROR_TEXT`，同文案 3 秒内只弹一次防渲染循环刷屏）；
  3. 请求失败 → `api/client.ts` 拦截器弹 `toastError`，**并且**给 `RequestError` 打 `handled = true`——全局兜底按该标记跳过，否则同一次请求弹两遍。新增错误出口时先判 `handled`，不要自己判断错误类型。
- **发版后旧标签页点菜单 → chunk 404 → 白屏**：三处入口全部接到 `utils/chunk-reload.ts`——`router.onError`（懒路由加载失败）、`window.vite:preloadError`（**必须 `preventDefault()`**，否则 Vite 重抛同一错误）、以及被兜底层识别出的同类错误；处置 = `sessionStorage` 闸门（`butler-chunk-reload-at`，15 秒窗口）内首次整页重载一次自愈，窗口内再失败改为提示 `STALE_ASSET_TEXT` 让用户 Ctrl+F5（防刷新死循环）。识别谓词 `isChunkLoadError()` 收 5 条浏览器原话，新增判定加进该函数、不要在调用点散写字符串匹配。

### 金额与日期

- **金额展示**：统一 `money()`（`utils/format.ts`，两位小数 + 千分位；空值显示 —）。
- **金额/数量输入**：一律 `MoneyInput`（字符串受控、出参恒 string、空即 `''`）——输入期净化（全角数字/千分位逗号/杂字符收敛为打字中间态并 nextTick 强制回写原生 input，DOM 与状态永不失同步）；失焦归一（half-up 舍入 → min/max 钳制 → -0 归一；`'-'`/`'.'` 中间态归空串，全程不抛异常）；聚焦全选（地址栏模式，支持替换型直改，非法 min/max 忽略钳制）。`n-input-number` 的 number 值违反 strict string 契约，禁用。
- **定位**：`MoneyInput` = 表单单格金额输入；开单/明细录入一律 EntryTable。
- **纯逻辑归位**：`utils/money-input.ts`（框架无关纯函数，按 `structure.md` 落 utils）；组件本体在 `components/ui/MoneyInput.vue` 平铺。
- **前端金额计算**：一律经 `utils/money.ts`（@butler/money-kernel 金额内核的宽容展示适配层）——Decimal 实例与折扣率常量唯一来源在内核，页面禁止散写金额算术（见 `backend.md`）；率的录入归一（`normalizeRateInput`/`clampRateText`）与展示取文本（`tryMoneyText`）同走该层，页面不得直引 `MoneyDecimal`/`dec`（lint 护栏 `check-decimal-imports` 拦）；大写金额转换工具函数供送货单打印。
- **日期**：展示走 dayjs 工具；**选择器用 NDatePicker 的 `formatted-value` + `value-format="yyyy-MM-dd"`**——naive 的格式 token 是 date-fns 风格（小写 `yyyy`），与 dayjs 的 `YYYY-MM-DD` 不同，写错不报错但值错。

### 组件复用

- **无 ARIA / 读屏语义（2026-12-19 用户裁决）**：内部系统不面向读屏用户，组件与页面不自设 `aria-*` 属性、`role` 语义角色或 `label` → `aria-label` 映射；表格内部按钮的 `tabindex="-1"` 保留，仅用于键盘流焦点顺序（非读屏语义）。
- **列表页骨架**：搜索区 + 表格 + 分页的模式复用 `components/shells/DictionaryPage.vue` 等通用件；动作带语义固定为**主操作（新建/批量）在 `#toolbar` 左、刷新/导出在 `#toolbar-right` 右**（B5 已全量归一）。
- **打印/导出**：打印一律独立组件，不复用页面布局；导出唯一落盘层是 `utils/export-xlsx.ts` 的 `downloadXlsx(aoa, filename, sheetName)`（**async**，内部惰性 `await import('xlsx')`，调用方必须 `await`；页面禁止各自复制一份包装）。**「导出当前筛选全量」不得页面内联分页循环**：`utils/collect-pages.ts` 的 `collectAllPages(fetchPage, pageSize)` 统一拉全量（先拉第 1 页判空/超限，`EXPORT_ROW_LIMIT = 5000` 内不超限才续拉；`status` / `total` / `rows` / `first` 四字段），`composables/use-list-export.ts` 的 `useListExport()` 提供 `exporting` 态、重复点击防护、`visibleColumns()`（自动滤掉 `actions` 列）与 `runExport()`；组 AOA 用 `exportRowsToXlsx()`。分页上限常量取契约包 `PAGE_SIZE_MAX / PAGE_SIZE_DEFAULT`，禁止散写 100/20。
- **搜索框**：统一 `components/ui/SearchInput.vue` 的 `<search-input v-model:value>`——默认按钮形态（NInputGroup 拼接主色"搜索"按钮，点击与回车等效，用于"草稿 + 按钮应用"制搜索页）；即输即搜 / 内联小搜索显式传 `:search-button="false"` 退回放大镜图标形态（clearable × 在图标左侧）。宽度经 class/style 透传；防抖与 `@update:value="() => setPage(1)"` 翻页复位由页面接线；页面禁止裸写 NInput 做搜索。
- **字段行**：统一 `components/ui/field-row/FieldRow.vue` 的 `<field-row label label-width align>`——纯布局基元不预设字号/颜色（排版语义由调用方 class 自带，输入行与账单金额展示行同用）；`label-width` number 按 px / string 原样 / 缺省自然宽（同组行传同值，金额列才竖向对齐；超宽截断且 title 供全文）；`align` center 默认 / baseline 大数字行 / start 多行内容；槽位子项 8px 横排可换行。语义契约见 `components/ui/field-row/README.md`（canonical）。
- **弹窗表单**：统一 `components/ui/ModalForm.vue` 的 `<modal-form>`——受控 `show` + `title/width`，传 `model` 才渲染 NForm 并在确认前校验（失败保持弹窗），默认取消/确认 footer（`loading` / `confirmText`），关闭动画标题由壳缓存；`hint` / `footer` 插槽扩展。样板：用户新增/编辑/重置密码、分类编辑。
- **日期区间**：统一 `components/ui/DateRangeFilter.vue` 的 `<date-range-filter>`——`label` 可选（传了才套 `field-row`），默认 260px，统一 `formatted-value` 与两个日期格式（坑⑳）；快捷项/复选框等附加控件走默认插槽；选择/清空后的 `setPage(1)` 由页面在 `@update:value` 接线。
- **行操作列**：统一 `components/ui/RowActions.vue` 的 `<row-actions :actions :more @more-select>`——`actions` 声明 `label/show/disabled/title/onClick`；`more` 直接透传 NDropdown options（保留函数式 label），只外抛 key；壳统一 text/primary/small 与 `@click.stop`。
- **单据详情页**：统一 `components/shells/DocDetailShell.vue` 的 `<doc-detail-shell>`——`loading/error/backPath/actionsVisible` + `header/items/amount/extra/actions` 五槽；三段间距、分割线、错误/加载态、9 行封顶都在壳内，页面只供内容与按钮条件。
- **明细底窗**：统一 `pages/sale/panes/DocItemsPane.vue` 的 `<doc-items-pane>`——`orderId/open/caption/columns/data/loading/summary/initialLoading`；面板 chrome、拖高、收起 tab、高度机构在壳内，页面只做查询与合计（槽位可按列降档）。
- **图表**：当前无图表组件——首页趋势图与 ECharts（vue-echarts/echarts）已随报表下线移除（2026-11-08），`TrendChart.vue` 及 `echarts`/`vue-echarts` 依赖已删。若要再引入图表，按需注册 chart/components/renderer 并只用 `defineAsyncComponent` 惰性加载（静态引入会拖垮首屏），组件落在独立文件，别把 `use([...])` 塞进页面。

### 表单

- **基础**：naive NForm/NFormItem（`:model` + `:rules`，提交前 `formRef.validate()`，reject 即校验失败保持弹窗）；规则与后端 zod schema 保持一致（人肉对照，**后端为准**）。
- **明细行录入**：走 EntryTable，不再用"表单 + 逐行 NFormItem"承载明细——表格统一后全仓已无逐行 `:model="item"` 用法。
- **编辑页差量提交抽纯函数**：页面同目录 `<域>-patch.ts`（样板 `utils/brand-patch.ts`、`pages/customer/customer-patch.ts`），可编辑字段面一律由契约常量派生（如 `CUSTOMER_SAVE_FIELDS`）——禁手抄字段清单（漏登记 = 编辑态该字段静默不保存），配字段面对账单测。
- **筛选下拉的"无筛选"态**：一律显式"全部"选项（value `'all'`，查询构建出口折叠为 undefined——样板 sale/List 业务员、product/List 品牌库存状态），禁"不限"占位符 + clearable（空态语义要可见可点）；远程搜索型选择器例外（如客户——选项区被搜索结果占据），保留"全部××"占位 + allow-clear。

### 页签栏与 KeepAlive（client/ 已落地，canonical）

- **机制**：`components/layout/tabbar/AppTabBar.vue`（纯视图壳）+ `stores/tabbar/`（model / actions / plan / refresh / reconcile / persistence 纯模块 + commands 编排 + internal 能力端口 + index 薄壳，全部可 node:test；分层与不变式见 `stores/tabbar/README.md`；自动滚动三层（纯几何/驱动器/触发决策表）与 GUI 自检清单见 `components/layout/tabbar/README.md`）。路由接线在 `app/router.ts` 的 `afterEach`（openTab 与 document.title 同址）——store 状态机不依赖任何视图挂载。打开页面即建签（身份 = `tabKey ?? fullPath`，单源 `tabIdentityOf`）、已开跳转；**全状态按身份单键寻址**（MRU 访问序 visitOrder、刷新 ticks+phases、守卫表同一键空间，fullPath 只是记录上的导航数据）；`cachedNames` 是 tabs+刷新状态的 **computed 派生**（refresh.ts `cachedTabNames`，KeepAlive :include 数据源），禁改回手动 sync（脱步 = 接保活即全签静默丢状态）。激活真相单一来源 = `store.activeIdentity`（afterEach 唯一写入，`activeFullPath` 为同源兼容导出），组件用 `store.isTabActive(tab)` 判激活、禁再自比 route.fullPath。
- **交互**：单击跳转；× 关闭（激活签按 MRU 访问序回最近访问的签——「从哪来回哪去」，空序退化位置邻接右→左，访问序内存态不持久化）；滚轮横移（deltaY/deltaX 择大）；拖拽换位（SortableJS 裸实例挂 strip（`use-tabbar-drag.ts`）：横向、仅非 affix 页签可拖、过滤 `.tab-close`、两侧 48px 内置边缘滚动；`onMove` 拒绝拖向 affix 节点，松手 `onEnd` 按页签身份一次性 `moveTab` 提交，`nextTick` 以 store 顺序校正 DOM；钉住签恒居头部——新建 affix 插入钉住区尾、水合稳定归位、moveTab 以连续钉住前缀为锚点钳制）；右键三项菜单（关闭当前/其他/全部，disabled 按可关签实时推导，NDropdown manual x/y）；条最右**刷新当前页签按钮**。
- **溢出滚动阴影**（macOS scroll edge effect 同款隐喻，client 已落地）：内容不褪色，溢出边缘压墨纱双层 inset shadow——token 档 `elevation.edge`（semantic.ts elevation 组，shadowBase 统一色源的双层合并值），消费只走 `shadow-edge` 工具类（**组件 CSS 禁写 box-shadow 声明**，check-client-tokens 规则四拦截，伪元素吃不到工具类故用真实 div）；两枚 shadow-anchor div（`v-if="overflowed"`）absolute 贴边、右缘 `scaleX(-1)` 复用同档；显隐 opacity 随 strip 滚动在首尾 20px（`--tabbar-shadow-size`）连续插值：strip `scroll-timeline: --strip-scroll inline` + shell `timeline-scope: --strip-scroll` 提升供元素引用；**无溢出必须卸载阴影**——Chrome 把 0 长度 scroll timeline 当 progress=1、fill both 残留末帧（坑 257），ResizeObserver + 结构指纹 watch 门控；不支持 scroll-driven 的浏览器降级为 IntersectionObserver 观察首尾签切 `strip-shell--more-start/end` + transition opacity 0.2s。自动滚动贴边按阴影带宽让出（margin 读 `--tabbar-shadow-size`，与 `scroll-padding-inline` 同口径；滚动命令 = rAF tween + settle 兜底 + 外部滚动检测的驱动器，见坑 264 与 tabbar README）。
- **关闭族契约**：命令层 `stores/tabbar/commands.ts`（`App.vue` setup 调 `provideTabbarCommands()` 建单例，视图与右键菜单经 `use-tabbar-commands.ts` inject 同一实例；公共 store 不暴露 close/refresh，破坏性能力只在 `internal.ts` 符号端口）——入参一律页签身份 `tabIdentityOf`（不传 TabRecord 快照）；四命令共用一把**单飞互斥闸**，进行中再点即时 `busy`（双击不双弹窗）。先由纯 `plan.ts` 产出关闭/刷新计划与确认目标（缺签/不可关/空集合直接失败），统一 `confirmDiscard` 聚合一次弹窗；await 后按**结构化事实复核**计划有效性（关闭 = 确认集合逐个仍存在且可关；刷新 = 目标存在且 fullPath 未变；实体标题写入/拖拽/重访不使计划失效），事实失效即中止不提交，提交只关闭精确确认集合、返回实际销毁记录与跳转目标；守卫按实际销毁身份显式释放、再 await 导航（导航失败先 `restoreTabs` 把已关记录回插、激活与路由重新对齐，再返回 `navigation-failed` 且携带已关闭记录）。命令结果统一判别式 `{ ok, reason, closed }`，不靠布尔猜成功；确认/导航/刷新异常经 `onError` 钩子上报（默认 console.error）后按取消/失败处理。× 钮 / 菜单 / 刷新按钮同路。
- **脏现场守卫（只拦破坏性动作）**：注册表 `composables/tabbar/tab-guard.ts`（key = `tabIdentityOf`：tabKey ?? fullPath；页面 `useTabDirtyGuard` 只登记 dirty getter，样板 `pages/product/BrandEdit.vue`）。普通切页签 / 应用内跳转 / 开新签不询问（KeepAlive 保留现场）；四类破坏性入口：①关签族（单/其他/全部）；②刷新页签（重挂载会丢草稿）；③tabKey 归一签的**换参替换**（`router.beforeEach` 仅 to-based，由 `tabReplacementTargetOf` 纯判定（**归位在 `stores/tabbar/plan.ts`**，label 走 `discardTargetOf` 与命令路径同源）：同键签已存在且 fullPath 不同才命中，回访同 fullPath 直接放行；**保存后须先清 dirty 再 replace**——BrandEdit 样板的隐式时序约定）；④浏览器离开/刷新（`tab-unload-guard` 全局单 `beforeunload` 监听，任一守卫 dirty 才拦；Safari 旧版需 `returnValue` 属明确取舍）。**关闭族守卫释放时机在导航成功之后**——导航失败 `restoreTabs` 回插时守卫未动，被回插的存活脏签再关仍弹确认（刷新路径不受此序影响：释放仍先于重挂载，靠 dispose 等值检查防误删新守卫）。**丢弃确认单活跃闸**（`discard-dialog-gate.ts`）：同一时刻至多一个丢弃确认，新确认或任何新导航开始（`router.beforeEach` 首、sweep 钩子）都会把挂起弹窗以**取消语义**收口（destroy + resolve(false)——悬挂 promise 会让导航永久 pending），命令弹窗与换参弹窗不再叠放、被取代导航的孤儿弹窗不再残留。批量关闭聚合单次确认；销毁后守卫按实际销毁记录显式摘除。
- **首页签 = meta.affix**：route-manifest `HOME_ROUTE_KEY` 单源，路由带 `affix: true`；closable = !affix 纯派生不入记录，首页图标/菜单 disabled/moveTab 锚点全绑 affix——禁止 index===0 与散写路由名字符串（首页 NavRouteName 为 `Home`，单源 `HOME_ROUTE_KEY`）。
- **新增路由页两件套**：①路由 name 全局唯一 + `meta.title` 页面名（页签/侧栏/document.title 全从此派生）；②页面组件 `defineOptions({ name })` = 缓存钥匙（默认取路由 name；同组件多路由用 `meta.cacheName` 指向）。缺 ② 页面可开但不保活。隐藏页签 `meta.hideTab`（不入签也不入访问序）。KeepAlive 渲染键 = `store.renderKeyOf(route)`（身份:刷新 tick 单源，AppLayout 不再手拼）。
- **页签归一 meta.tabKey**：归一签以 tabKey 为页签身份（`tabIdentityOf = tabKey ?? fullPath`，store 查重 / 渲染键 / 守卫键 / 替换判定全走这一函数；一个 tabKey 只允许一个页签实例，多单据页签须另立身份模型，不能复用 tabKey）——同键换参数 = 原位替换内容不裂签（KeepAlive 单实例）；组件自行 watch 路由参数重装载（样板 `pages/product/BrandEdit.vue` 的 loadFor）；保存成功后 `router.replace` 换 fullPath 走同一归一签。只读详情页不声明 tabKey（fullPath 多签保留，对比场景成立）。
- **持久化与启动校正**：手写适配器 `stores/tabbar/persistence.ts`（key `butler-tabbar`，版本信封，只存 tabs 白名单字段；损坏/版本不符/非数组整包弃、坏条目逐条严格形状校验丢弃保留好条目、隐私模式静默降级），watch(tabs) 即存，不引 pinia 持久化插件（水合必须过校正，通用 restore 不懂）。App.vue setup 内 `init(router)`（早于首屏渲染）→ `stores/tabbar/reconcile.ts` 按当前路由表重算 cacheName/title/tabKey/affix、弃死签（判据「命中链为空或解析 fullPath 与记录不一致」）、同 fullPath/tabKey 去重、钉住签稳定前置；归一签 openTab 分支同步刷新 cacheName/title（改名不静默失保活）。
- **刷新页签**：刷新键与两阶段状态单源在 store 的 refresh 状态（按页签身份记 `pending|reloading`：`pending` 覆盖确认占位、`reloading` 期间独占缓存名才从 `cachedNames` 摘除触发 KeepAlive 旧实例剪枝，共享缓存名不动 include；tick 常驻刷新状态、phase 随刷新会话生灭）；命令层在任何 await 前经 `internal.beginRefresh` 取 `RefreshClaim`（并发同签返回 null 即 busy；claim 的 commit/cancel 终态保证占位必释放），确认后复核路径事实再先释放守卫再重挂载（claim.commit 内单点完成 tick 推进 → nextTick → 回落 → 释放）；渲染键读 store `renderKeyOf(route)`、刷新按钮 disabled 读 store `isRefreshing(identity)`，命令层不持有全局 refreshing 布尔。样板：`pages/product/`（ProductBrand 列表 + ProductBrandEdit 归一签 + mock 数据层 `api/dictionaries.ts`——接真 api 只换数据模块页面零改动）。

### 表格

- **一律表格家族**：`components/ui/table` 的 `<data-table>`（数据展示：勾选/拖宽/列显隐持久化/固定列/Naive 同款视觉与悬浮滚动条；只读文书/mini 表走 `height="auto"` 最小配置）与 `<entry-table>`（开单：键盘流/候选层/校验标记/fixedRows）——DataTable 用 `data-table/` 独立极简内核（主题变量从 Naive 公共主题解析），EntryTable 沿用 `core/`+`shared/` 旧内核，两表共享滚动条组件但视觉变量隔离；自研轻量内核 + Naive 同款皮肤，TanStack 不引入；**泛型行模型** `<Row extends object>`（DTO interface 直接当 Row，页面回调零断言）。DataTable 只渲染传入的当前页行，**不做排序/分页切片/汇总计算/行内编辑**。**canonical = `client/src/components/ui/table/README.md`**（分层/心智模型/API 表/行为契约/虚拟滚动扩展点）；演示页 `/dev/table`（route-manifest `kind: 'hidden'` 注册，dev 走查载体）。
- **分页**：分页条放 `ListShell` 的 `footer`（`n-pagination` + `v-model:page/page-size`；DataTable 只接当前页 `data` 与 `start-index`）。默认页大小与选择器档位取 `utils/pagination.ts` 的 `DEFAULT_PAGE_SIZE` / `PAGE_SIZE_OPTIONS`（源自契约包 `PAGE_SIZE_DEFAULT / PAGE_SIZE_MAX`），**禁止散写 20/100 或裸数组 `[10, 20, 50, 100]`**——契约收紧后裸档位会给出服务端必拒的值（400）。**页码必须回收**：接 `usePagination(page, pageSize, total)` 自动钳页（total 收缩越界自动拉回）；乐观删除（先 `clampTo(total - 1)` 再请求）与新建跳末页（`setPage(pageCount(total + 1))`）仍归页面。
- **抽屉/浮层里的表格查询**：同一组件被不同主体复用（如按档案 id 切换的明细抽屉）时，`placeholderData` 不能直接写 `(prev) => prev`——换主体会把上一个主体的行和计数顶在第一帧，用户读到的就是「这条档案的引用」。必须按主体 id 隔离：`(prev, prevQuery) => prevQuery?.queryKey?.[3] === id.value ? prev : undefined`（queryKey 里 id 的位置要在注释里写明，它不参与类型检查）；同时标题在无数据时显示「…」而不是 `?? 0`（换主体瞬间报 0 会被读成「没有商品引用它」）。关键字检索同样要过 `useDebounced`，且 `watch` 的是**防抖值**而非原始值，否则一次输入会拆成「旧词 + 新词」两次请求。护栏：Playwright 用 `page.route` 注入 900ms 延迟，断言切换主体首帧不含上一主体的行与计数。
- **列表查询参数**：分页/日期窗/空串三件机械转换走 `utils/list-query.ts` 的 `pageParams()` / `dateWindowParams()` / `optionalText()`；**字段映射仍写在各页 `listQueryParams`**（各页筛选项本就不同，硬合并成万能工厂是假抽象）。列表查询与导出必须共用同一个 `listQueryParams`，不许各写一套。搜索无命中的引导文案统一取 `utils/empty-hint.ts` 的 `EMPTY_SEARCH_HINT`（`e2e/pro-table.spec.ts` 有断言直读这句，改文案须同步护栏）。
- **自定义格**：一律 `slot` 列 + 模板 slot（`cellRendererFn`/`gridOptions`/`apiRef` 等旧通道已无；样例 `pages/product/List.vue` 的操作列/状态列/改价格）。
- **行内色与对齐**：正负数/状态色用语义 token（`--bp-success/--bp-warning/--bp-error` → `text-success` 等工具类，与 NTag type 同源）；数字列右对齐 + `tabular-nums`、表头 500 字重、空值降噪"—"。token 刻度见 `frontend.md`。**单据状态 → 标签色的映射唯一来源是 `utils/status-color.ts`**（`SALES/PAYMENT/PURCHASE/STOCKTAKE_STATUS_COLOR` + `statusTag(value, colors, names)` 出 `{ type, text }`），页面禁止再写 `const STATUS_COLOR = {...}`；色调属纯前端观感、不上 wire，故不进契约包。
- **图标**：一律 `<app-icon name="..." />`（新前端注册表 `components/ui/app-icon/icons.ts`；legacy `ui-icon` 路径读作 `legacy-client/src/components/ui/ui-icon/`），禁止直接 import lucide。**图标档（canonical，2026-12-19 起值归 naive，坑 268）**：icon 值＝naive 图标通道镜像（secondary/strong→closeIconColor rgb(102,102,102)·placeholder→clearColor·disabled→iconColorDisabled·inverse 常量；body 控件墨与 inverse-weak 退役）——naive 无图标供应，对齐的是值不是组件；伴随图标**不写色类**继承宿主 currentColor；图标即整个点击目标（图标钮）＝AppIconButton 内置默认皮肤（`text-(--bp-icon-secondary)` + hover/active 实底钮底 `--ib-hover/pressed`（naive closeColorHover/Pressed 的 `rgba(0,0,0,.09/.13)`，别名块本地登记））；消费方改外观统一用 `class` 覆盖（默认皮肤在 `@layer components`，工具类在 `@layer utilities` 天然胜出），如页签×＝placeholder→secondary 并沿用默认钮底、侧栏+＝主色系 hover/active；需无底时显式写 `hover:bg-transparent active:bg-transparent`；禁用统一 `text-(--bp-icon-disabled)` + pointer-events-none；退占/清除钮 `text-(--bp-icon-placeholder)`→hover `text-(--bp-icon-secondary)`；反白面板图标 `text-(--bp-icon-inverse)`；语义图标（消息/反馈/状态）走五 hue `*-text` 不入中性阶。判定口径不变：图标随宿主文字走就吃宿主档，只有图标自身是操作目标才自取图标档。
- **开单页键盘流**：搜索格回车 = 选中首个结果填充行 → 焦点跳数量框可直改，全程可不碰鼠标；异步候选未高亮时的"回车选首条"兜底见 `../archive/pitfalls.md` ⑭。
- **打印表豁免**：打印视图保留原生 table（物理墨/黑框/mm 规则不同）。

---

## B. Tailwind CSS v4 与设计 token（原 tailwind.md）


> 锚 = OKLCH 参数源（唯一改色入口）+ naive-ui 组件引擎：token 三层分层 + 构建期生成静态 CSS + 语义词汇收口（色板禁入模板）。

### 架构：tokens/ 参数源与三层 → 双消费端 + 三生成物

```
styles/tokens/
  oklch.ts      参数源（唯一改色入口）：六阶 hue/chroma + 锚点亮度（50-300/900-950 固定、400-800 按对白对比度 2.4/3.5/4.7/7.2/10 解算；neutral 阶覆写 {500:4.9, 600:5.8} 双过 AA（供图表/自绘中性色；文字域 2026-12-19 起归 naive 原生见坑 267）、800-950 收炭灰——坑 246；warning 阶覆写 {400:2.3, 500:2.7, 600:3.2} 钉金琥珀 #d17b1d——黄橙被 4.7 压暗即读棕，坑 252；error 阶钉正朱红 #cb4542 与 warning 拉开色相差）
                + 生成期断言（600≥4.5（warning≥3.0）/ 700≥7.0 / 800≥9.5 / 500≥3.3（warning≥2.5）/ 700-on-100≥5.9 / 零降色度越限，违例 tokens:build 即红）；色彩科学（OKLCH→sRGB 转换/色域收缩/WCAG 亮度对比）委托 culori（devDep 仅构建期，2026-12-18 起）——oklch.ts 只留参数政策、对比度解算（二分）与断言，手搓矩阵/gamma/降色度循环已退役；亮度口径随之收敛为最终渲染 hex 的真实 WCAG 亮度（旧口径是 gamma 编码前的线性近似，全量色阶低位 ±1/255 漂移、对比度全数仍在各自 floor 之上）
  palette.gen.ts  生成物：六阶 hex（L0 色阶）——naive 主题与图表消费具体 hex（naive 对颜色做 JS 运算，不能传 var()）
  tiers.ts      L1 档位：字体双族（system-ui 栈 + mono 栈）、字号 11-30 十档（行高成对）、间距 2-48、
                圆角 xs/sm/md/lg/xl = 4/6/8/12/16、影四档 none/xs/sm/md/lg、动效 120/200/300 + ease、层级五档（密度组/表格刻度随组件接入补入）
  derive.ts     withAlpha（line 与浅影的透明墨基底；态层纱随 state 族退役删除——悬停反馈改抄 naive 原生行为，坑 271）
  semantic.ts   L2 语义层，按概念分族（每族封闭、族内同构、只回答一个问题）：plane 静态面（这块底是什么）/ ink（值＝lightTheme.common 镜像：strong/label→1 档·body→2 档·secondary/aux→3 档·placeholder/disabled→原生——不自研灰阶，naive 升级自动跟随）/ icon（值＝naive 图标通道镜像 4 档：secondary→closeIconColor·placeholder→clearColor·disabled→iconColorDisabled·inverse；strong/body 退役，hover/pressed 钮底外迁 `--ib-*` 别名块——坑 271）/ line 结构线（hairline/divider 透明结构线 + tableGrid/tableFrame 表格专用不透明中性线，永不带色、永无 hover）/ 五 hue 四态（base 600·hover 500·pressed 700·bg 100·surface 50·border 200·text 700）/ elevation（card/overlay 两档）/ corner；2026-12-18 重划：surface 族拆 plane+state、line 族拆 line+stroke，死 token line.interactive 退役，工具类名一律编码家族（bg-plane-card/border-line-divider）；2026-12-19 stroke 族整族退役——控件描边与焦点由 naive 原生派生（坑 269），state 族整族退役——悬停反馈改抄 naive 原生行为（坑 271），plane/elevation 各删零消费成员
  registry.ts   登记表：semantic → --color-* 工具类名（坑 57：文字色裸名 --color-strong→text-strong；hue 四态 base 取裸名 --color-primary→bg-primary）
  index.ts      汇出口（'@/styles/tokens' 解析目标）
    ├─→ scripts/theme-vars-cli.ts（node 24 原生跑 .ts）驱动 scripts/theme-vars-lib.ts 渲染三生成物（committed）：
    │     tokens/palette.gen.ts   L0 色阶 TS
    │     styles/theme-vars.css   :root --bp-* 全量值集——未分层声明压过 @layer theme；:root 继承使 teleport 浮层同饮一源；每 var 单行（git diff 可读）
    │     styles/theme-bridge.css @theme inline 桥——工具类编译为 var(--bp-*) 引用而非内联值（透明度修饰走 color-mix）
    │     生成 = pnpm --filter @butler/client tokens:build；dev 下 vite 插件 butlerThemeVars 在 tokens 变更时自动重生成
    ├─→ styles/naive-theme.ts → buildNaiveThemeOverrides：common 一层收口 + 组件白名单（2026-12-18 用户裁决「细节回归 naive 原生」；2026-12-19 用户裁决「文本不自研、就用 n-text」——文字四钉退役，全站文字归 naive 原生通道，模板词汇迁 n-text，ink 降级为自绘层的 naive 值桥）：
    │     common（全站唯一钉值处；文字无钉——naive 原生值接管：1=rgb(31,34,37)·2=rgb(51,54,57)·3=rgb(118,124,130)·占位=禁用=rgba(194,194,194,1)，组件槽位默认引用 common 不钉即原生）：品牌五色四态（控件 hover/focus 主色描边+2px 环由 naive 公式推导，坑 242/243）/ 圆角两档（control 6·minor 2）+ scrollbarBorderRadius chip
    │     组件白名单（两类可钉）：圆角族——naive 自有默认＝common.borderRadius 6px、分化档够不到：Button tiny chip / Pagination 页码 chip+大小选择器 peers chip（坑 247）/ Tag chip（坑 245）/ Card·Alert·Notification container+关闭钮 minor / Modal peers Card overlay+minor / Dialog·Drawer·Image·Upload overlay / Tabs control+关闭钮 minor / Descriptions container / Drawer·Message 关闭钮 minor——naive closeBorderRadius 默认＝整档 borderRadius（非 small），关闭钮必须钉；刻意档唯一保留＝选中态高亮文字 primary-700（Select/Popselect 菜单 InternalSelectMenu.optionTextColorActive 经 peers、Dropdown optionTextColorActive/ChildActive——naive 默认＝primaryColor 本色 600，2026-12-18 用户目验裁回深主色与 hue text 槽同源）
    │     禁钉清单：逐组件文字槽/图标槽/禁用态槽一律不钉（唯一例外＝白名单选中态高亮）；细节全部回归 naive 原生值（箭头、禁用字、Empty、占位、Input 后缀、icon 通道）；旧文字刻意档（Form label 次级墨、DataTable 表头 ink.label+13px）已随「文字归 naive」退役——表单标签原生 1 档（比输入值深，naive 方向）；DataTable 视觉由 `data-table/theme.ts` 从 Naive 公共主题解析（含表头/行/圆角/滚动条），样式表零颜色字面量；App.vue 与 api/toast.ts 同吃这份 overrides
    └─→ styles/index.css 手写部分：@import tailwindcss + 两 CSS 生成物 + --spacing/--container-*
```

- 改色只改 oklch.ts 参数、改档位只改 tiers.ts、改语义只改 semantic.ts，重新 tokens:build 提交三生成物；对比度断言挂生成期，改参数破坏步号等价即红。文字灰度禁止自研：ink 值一律镜像 naive（semantic.ts 里 import lightTheme）。
- 新鲜度守护：忘跑 tokens:build 被 `pnpm --filter @butler/client tokens:check`（挂根 lint）拦下；三生成物勿手改（手改会被 check 比对出来）。
- 禁写守护 `scripts/check-client-tokens.mjs`（挂根 lint）：hex 唯一合法位置 `styles/`（tokens/ 为参数源）；色板族类（zinc-/blue-…数字阶）与 bg-white/text-white 禁用；shadow-[ 字面量与 box-shadow: 字面量禁用（任意值括号只许 var 消费）；text-[Npx] 字号任意值禁用（40px hero 例外）；p/m/gap-[Npx] 节奏任意值禁用；rounded 只许语义五名（含单侧变体）与内置 full/none，raw 刻度名与 rounded-[ 任意值禁用（规则七）。打印体系豁免。
- **坑 57（必记）**：`@theme` 键名去掉 `--color-` 前缀即工具类后缀——文字色必须裸名（`--color-strong`→`text-strong`；写 `--color-text-strong` 会生成 `text-text-strong`，模板里的类静默不存在）。
- 暗色模式预留：oklch 引擎补 `.dark` 值集 + naive darkTheme，架构不动。
- 已知代价：桥放在被 `@import` 的文件里时，Tailwind 会把映射变量发射进 theme 层（+~1.5KB minified、define-only 无消费方）；若要抠掉得把桥退回入口文件内联生成，不值。

### Token 速查（值见 tokens/，此处只列语义与工具类）

| 族 | var（--bp-*） | 工具类 |
|---|---|---|
| 面（plane 静态面） | plane-canvas(50)/plane-card(白卡)/plane-elevated(浮层白)/plane-header(50 混白50%≈#fafbfc，须不透明实色——sticky 表头不透滚动内容)/plane-sunken(100)——inverse/inverse-deep/mask 零消费已删（坑 269） | bg-plane-canvas、bg-plane-card、bg-plane-elevated、bg-plane-header、bg-plane-sunken |

| 结构线（line，永不带色、永无 hover） | line-hairline(墨900@6%)=面板内部分隔/弱行线；line-divider(墨900@12%)=壳边/区域分割/汇总行顶线/固定列缘（透明墨线压宿主面重量恒定）；line-table-grid(#dfe3e8)=开单表内部网格线/行线；line-table-frame(#d2d8e0)=开单表外框/表头下边界（后两者为表格专用不透明中性灰，避免 alpha 压在 hover/选中底色上深浅不一；控件边界与焦点由 naive 原生派生，stroke 族已退役） | border-line-hairline、border-line-divider、border-line-table-grid、border-line-table-frame |
| 字 | ink=naive 原生镜像桥：strong/label=1 档 rgb(31,34,37)、body=2 档 rgb(51,54,57)、secondary/aux=3 档 rgb(118,124,130)、placeholder/disabled=rgba(194,194,194,1)、inverse 常量（inverse-weak 已删） | 模板文字一律 `<n-text>`：depth=1 标题强调、默认正文、depth=3 说明元信息、type=五 hue；自绘 CSS/状态类消费 var(--bp-ink-*)（如 text-(--bp-ink-strong)）；旧 text-strong 七工具类已退役（坑 267） |
| 图标 | icon=naive 图标通道镜像 4 档：secondary=closeIconColor rgb(102,102,102)、placeholder=clearColor #c2c2c2、disabled=#d1d1d1、inverse 常量（strong/hover/pressed/body/inverse-weak 已退役或外迁，坑 268/271）——图标钮钮底归 `--ib-hover/pressed` 别名块（naive closeColorHover/Pressed）；语义图标=五 hue text 槽（判定与档位见 §A「图标」） | 图标钮默认中性皮肤内置、外观走 `class` 覆盖；语义图标走 text-<hue>-text |
| 状态 | 五 hue 四态七槽：primary/success/warning/error/info 的 base(600)/hover(500)/pressed(700)/bg(100)/tint(50)/border(200)/text(700) | bg-primary(-hover/-pressed/-bg/-tint/-border)、text-primary-text、border-primary-border（五 hue 同构） |
| 圆角 | corner 语义五档封闭：minor 2/chip 4/control 6/container 8/overlay 12（rounded-full/none 内置；Tailwind 默认刻度 --radius-* 已封口） | rounded-minor/chip/control/container/overlay（单侧变体 rounded-t-control 同源） |
| 阴影 | shadow-card(950@8%+4% 双层=卡片/表格)/shadow-overlay(950@10%=浮层下拉)——影色唯一近黑 950；none/subtle/modal/edge 零消费已删（坑 269） | shadow-card、shadow-overlay |
| 字号 | text-11…30 九档（11/12/13/14/16/18/20/24/30），行高 16/18/20/22/24/26/28/32/38 成对 | text-11…text-30 |
| 间距 | --spacing: 4px 基准（index.css 手写） | p-4=16、gap-2=8、py-0.5=2 |
| 布局 | layout-header(48)/tabbar(40)/sidebar(104)——壳层结构三常量单源（scale.ts layout 组，JS 数值与 CSS var 同源；侧栏已无折叠两态） | h-header、h-tabbar、w-sidebar |
| 侧栏参数 | layout.sidebarBrand(56)/sidebarItem(40)/sidebarItemGap(4)/sidebarPanelGap(8)/sidebarPanelMargin(12)/sidebarPanelColumn(192)/sidebarPanelPadX(12)/sidebarPanelPadY(16)；motion.sidebarPanelClose(140ms)——侧栏专属几何/时序单源 | h-sidebar-brand、h-sidebar-item、gap-sidebar-item-gap、ml-sidebar-panel-gap、w-sidebar-panel-column、px-sidebar-panel-pad-x、py-sidebar-panel-pad-y；JS 读 scale.layout.* / scale.motion.* |
| 动效 | dur-fast/base/slow = 120/200/300 + ease-standard（=naive 标准曲线 .4,0,.2,1）/exit（.4,0,1,1）；**transition 工具类默认节拍已桥接 = slow 300ms + ease-standard**（compiler 显式 default-transition 桥，显式 duration-N 可覆盖） | duration-120…、ease-standard、ease-exit（不写 duration 即默认节拍） |
| 层级 | z-dropdown(1000)/sticky(1020)/drawer(1040)/modal(1060)/toast(1080) | z-1000…（CSS 用 var(--bp-z-*)） |
| 字体 | font-sans（system-ui 栈）/ font-mono（金额、数量、单号一律 mono） | font-sans、font-mono |

### 使用规则

- **颜色禁散写**：模板只写语义类或 `var(--bp-*)`。色板族（zinc-/blue-…数字阶）与 bg-white/text-white **禁用**（check-client-tokens 规则二/三）——直写即绕过语义层，暗色/换肤全站漏改。hex 唯一合法位置 `styles/`（tokens/ 为参数源）。
- **悬停反馈=抄 naive 原生行为（2026-12-19 state 族退役，坑 271）**：容器 hover 取各自 Naive 通道——DataTable 行 hover 取 Naive DataTable `tdColorHover`（`data-table/theme.ts` 解析），页签药丸仍用别名块本地登记的实底灰 rgb(243,243,245)（naive hoverColor 直抄，别名块＝模块视觉决策登记表）；图标钮反馈由 AppIconButton 内置默认皮肤（naive closeColorHover/Pressed 实底灰）+ 消费方 `class` 覆盖（需要无底变色就显式覆盖 hover/active 背景），不再有全局状态纱。
- **L2 模块组合层（2026-12-18）**：有自有皮肤的区域在模块 CSS 头部声明**封闭别名块**——`--pt-*`（table.css，EntryTable 原型样板；DataTable 视觉改走 `data-table/theme.ts` 注入的 Naive 主题变量）/`--sh-*`（shells.css）/`--tb-*`（tabbar.css）/`--sb-*`（sidebar.css）/`--ib-*`（icon-button.css）——行 hover 底/钮底等模块级交互面允许 naive 值本地登记（rgb()/rgba() 直抄，坑 271），其余取值只准引 `--bp-*`。别名挂在模块根类（`.pt-root`/`.sh-skin`/`.tb-skin`/`.sb-skin`，`<style scoped src>` 引入）随 DOM 树继承，teleport 断继承的子树根部自带（样板 SidebarFlyoutPanel）；模块模板经任意值类消费别名（`bg-(--sh-face)`、`border-b-(--tb-edge)`）。**别名块 = 该模块视觉决策登记表**：新视觉决策先进别名块再消费，模块内禁直连全局 `--bp-*`；别名只收「面/线」的映射与模块组合配对（如激活 pill 的底+字成对收编，tabbar/sidebar 激活态统一指向 primary-bg（state.selected 已退役，坑 270）），ink/hue 文字档与状态色、排版/圆角/动效是全球词汇、直接用全局类不进别名块。
- **宽度写在包装层**：naive 自身样式是未分层 CSS（.n-select 自带 width:100%），压过 @layer utilities 的宽度类——n-select 等组件上直接写 w-* 会静默失效（坑 237）；宽度一律写在包装 div。
- **间距一律刻度类**：`--spacing: 4px` 基准下 p-4=16、gap-2=8、py-0.5=2——布局节奏 4/8/12/16/20/24/32/40/48，2 只作光学微调；节奏任意值禁用（规则六）。**结构常量只进 layout 组**：壳层尺寸（header/tabbar 高、侧栏宽度）单源于 `spec/scale.ts` layout 组，模板消费具名类（h-header/h-tabbar/w-sidebar）、JS 消费 `scale.layout.*` 数值，禁再散写 `w-[Npx]`/`h-[Npx]` 任意值；新增壳层尺寸先进组再消费，编译期经 tokens:build/check 守护。
- **字号只用九档 text-11…30**（11/12/13/14/16/18/20/24/30，行高自动成对），不写 `text-[Npx]`（40px 登录 hero 例外）；字重只用 400/500/600/800。**角色映射**：大标题/数字看板 `30`、页面标题 `24`、区块标题 `20`、节标题 `18`、强调正文/卡片标题 `16`、默认正文/表单 `14`、表格家族单元格固定行高与 14px/21px 内文（DataTable 表头/行 44px、水平 padding 12px；EntryTable 36px/8px；slot 不撑行高，详见 table README）、标签/caption/Tag `12`、单行 meta `11`。**11px 边界**：仅限单行、以数字/拉丁字符为主的内容（时间戳、单号、ID、条码、表尾合计），禁止用于中文标签或多行段落。
- **圆角只说语义五名**：`rounded-minor/chip/control/container/overlay` + 内置 `rounded-full/none`；落点：实心按钮不落 minor（tiny4/small6/常规6——同高度下实心面比描边控件读感钝半档）、内件（Checkbox/选项高亮/关闭钮）=minor、紧凑小件（页码/Tag）=chip、描边控件与浮层面板=control（**small 描边控件例外走 chip**，naive 无尺寸槽位、由 naive-patches 覆盖）、卡/分区/侧栏项=container、弹窗=overlay；raw 刻度名（rounded-xs…xl、2xl/3xl/4xl）已随封口退役、`rounded-[` 任意值禁用（规则七）——桥里没发射的类名 Tailwind 静默丢弃成死类（坑 248）。
- **阴影禁字面量**：影四档封闭（xs/sm/md/lg，lg=模态深投影），写 `shadow-xs…shadow-lg` 或 CSS `var(--bp-shadow-*)`；`shadow-[` 字面量与 `box-shadow: 0…` 字面量禁用，任意值括号只许 var 消费（如 `shadow-(--bp-shadow-md)`）；inset 结构性绘制（选中环/固定列渐隐缘）豁免。
- **金额/数量/单号一律 font-mono 右对齐**——MoneyText/DataTable 收口（组件接入时落地），页面不直写。
- 类名静态可扫描（禁运行时拼接）；被 naive 运行时注入样式压制时用 `!` 后缀。
- **反向：源码里别写「类名形态的字面量」**（坑 67）——扫描器按全文抽候选，不分注释/字符串；并列说明用「与」分隔。
- **CSS 注释内禁「星号紧跟斜杠」连写**（坑 53）；编辑器装 Tailwind CSS IntelliSense。
- canvas 渲染不吃 CSS var：`getComputedStyle` 读取或 import tokens 同值（echarts 接入时照此处理）。
- **naive 外观只进 naive-theme.ts**：业务代码禁止散写 theme-overrides 与 --n-* 变量（坑 ㉞ naive DOM 不吃 scoped 样式不变）；新增覆盖先查 GlobalThemeOverrides 槽位，取值一律引用 semantic。**槽位纪律（2026-12-13 用户定夺）**：只钉纯值槽位——xxxColor / 圆角 / 字号字重 / 阴影档；复合表达式槽位（`border*` = `1px solid 色`、`boxShadow*` = `0 0 0 Npx 色` 这类）一律不碰，它们承载交互态语义——钉灰阶 = 改写 hover 语义、传裸色 = 环静默消失（坑 242）；想改控件交互态 = 钉 common 五色让 naive 公式推导（borderHover/borderFocus/boxShadowFocus 全系由 common 五色派生，钉 common 即钉全套交互态且格式天然正确）。
- **naive-patches.css（styles/）**：只收「GlobalThemeOverrides 槽位表达不了、经裁定」的集中重声明（走上方「自有 --n-* 变量」通道），取值一律 `var(--bp-*)`，业务代码禁止往里加规则；写补丁先在 DevTools 查 naive 实际编译出的选择器，**特异度必须压过 naive 的 cssr 嵌套编译**（坑 244）；naive 升级弃用变量或改序列化时规则静默退回原生值，属可接受降级。现行三条——Select/Popselect 选项高亮圆角走 corner.minor（面板 control − 内缩 4 同心，坑 244：InternalSelectMenu 面板与选项高亮共用同一圆角变量）；Dropdown 选项高亮同款（`.n-dropdown-option-body`）；small 描边控件圆角走 corner.chip（`.n-input.n-input--small-size` 与 `.n-base-selection[style*="--n-height: 28px"]` 压 border-radius **属性**层——根节点的 `--n-border-radius` 是内联 cssVars 够不到，坑 251；序列化变化即静默退回 control 档）。**颜色/状态类细节不进补丁、随 naive 原生派生**（2026-12-18 用户裁决：适配层只做圆角分化——逐组件细节态覆盖是无底洞，禁用描边降档与星期表头退墨两族补丁已退役；stroke-control-disabled「保留供自绘件」已随 stroke 族整族退役撤销，坑 269）。

### 壳分型与页面骨架

- 新前端 `client/src/components/shells/`：列表页统一 `<list-shell>`（单层白面，皮肤词汇表在 `shells.css` 的 `--sh-*` 别名块：`--sh-face` 白面 + `--sh-edge` 区块线，根 `rounded-container` 无阴影；`toolbar` / `toolbar-right` / `footer` 槽；表格 `:bordered="false"` 通栏贴面；内容区 `min-h-0 flex-1` 内部滚动），表单页统一 `<form-shell>`（同白面；内容区 `px-8 py-6` 居中限宽、内部滚动，`footer` 固定底栏），契约见 `client/src/components/shells/README.md`。`AppLayout` 内容区只提供外灰缝（`p-3`）与 `bg-plane-canvas`，不包白卡；页面禁止自写内容内边距或套第二层白卡。单据页 DocShell 待迁移时按同口径补。
- 旧版三壳（`legacy-client/src/components/shells/` 的 ListShell/FormShell/DocShell，内容内边距 16/60-30/20 档）仅作历史参考，新前端刻度统一走 token：外灰缝 8、列表横向 16 / 纵向 12、圆角 `rounded-container`。
- 表单内容限宽 `max-w-form`（1040）/ `max-w-form-narrow`（720）；单据卡 `max-w-doc`（1160）。
- naive 组件 DOM 不吃 scoped 样式（坑 ㉞）：只能声明式 props、attrs 内联样式、或其自有 `--n-*` 变量。

### 打印体系豁免

`print-paper-css.ts`、`utils/print/delivery-note.ts`、`Print*.vue` 保留物理墨/宋体/mm 规则与原生色值，**不进** token 体系（守护脚本已白名单）。

### 视觉回归护栏

`e2e/visual`（`pnpm e2e:visual`）：14 关键路由像素基线，等价重构验收 = 不更新基线全绿；有意变更才 `--update-snapshots`。详见 testing.md。

---
- **id 是不透明字符串（2026-11-24）**：契约 id 全部是十进制字符串；前端不做 `Number()`/`parseInt()`、不参与算术与大小比较，Map/Set/选择态直接用 string。路由参数原样取（不要再 `Number(route.params.id)`）；分类虚拟哨兵用字符串常量（`ALL_CATEGORY`/`UNCATEGORIZED`/`PARENT_NONE`），不要与真实 id 混。DataTable 跨页选择的 key 恒 string 归一（组件内置），禁止“数字串转回 number”的兜底。
