# 前端通用约定

> 只放"前端通用、不看就出错"的横切约定。领域 canonical 各归其位，此处只留指针：
> 表格 → `client/src/components/ui/pro-table/README.md`；样式/token → `tailwind.md`；
> 金额口径 → `money.md`；结构分层 → `structure.md`；表格类踩坑 → `../pitfalls.md`。

## 请求层

- **请求封装**：Axios 实例统一注入 `Authorization: Bearer <token>`（token 存 localStorage）、全部 POST + JSON body、timeout 30s；成功响应直接解出 `data`。落地件 `api/client.ts`。
- **响应拦截器（按序）**：HTTP 401 → 清登录态跳登录页；403 → 提示无权限；500 → 提示系统繁忙；超时 → 提示"请求超时，请重试"；`code !== 'OK'` → 默认 `message.error(message)`（特殊错误码按契约联合类型分支处理）。落地件 `api/client.ts`。
- **重试策略**：mutation（开单/改库存等写操作）**绝不自动重试**——防重复开单，防重靠按钮 loading + 单号唯一兜底；query 自动重试 1 次。落地件 `api/query-client.ts`。

## 状态层（vue-query）

- **queryKey**：首位 = 模块名（如 `['product', 'list', params]`），响应式参数放 ref/computed 进 queryKey；写操作成功后按模块 invalidate（`invalidateQueries({ queryKey: ['product'] })`）。落地件 `api/query-client.ts`。
- **返回值一律在 setup 顶层解构**：`const { data, isFetching } = useQuery(...)`——脚本读 `.value`、模板直接用；响应式选项（如 `enabled`）传 `computed(() => ...)`。v5 返回普通对象 + 自定义 ref，嵌套取 `query.data` 拿到的是 ref 壳（表格静默空表），详见 `../pitfalls.md` 63/⑲。
- **loading**：列表 loading 统一由 `isFetching` 驱动 ProTable。

## 路由与会话

- **路由守卫**：`router.beforeEach` 统一判 token（未登录跳 `/login`），仅此一项——**没有权限拦截**（2026-11-02 起系统无权限码，登录即达全部页面）。落地件 `router/index.ts`。
- **不要复活权限判断**：不存在 `usePermission()`，别写 `role === 'admin'` 或按钮级/列级显隐；确需"这操作危险"的表达走二次确认（Popconfirm）与审计，不走权限。
- **路由树与 auth store**：`/login` + 主布局嵌套路由（各模块懒加载）；pinia + persist 持久化 token/用户（localStorage key `butler-auth`）；登录后按 `mustChangePassword` 引导改密（`pages/Login.vue` → `/change-password`）。

## 提示与兜底

- **错误提示唯一弹点**：`api/toast.ts` 用 naive-ui `createDiscreteApi(['message','dialog'])` 建组件树外实例——axios 拦截器统一弹 `toastError`，业务代码用 `toastSuccess/toastWarning/toastInfo`；可撤销的高频操作（如开单删行）用 `toastUndo(text, onUndo)`（替代打断节奏的确认框）；作废/取消类确认统一 `confirmWithReason`（`composables/confirm-with-reason.ts`，原因必填）。**不装 message/dialog Provider，组件内禁止直接 `useMessage()`**。
- **失败呈现可交给调用方（2026-11-03）**：默认 toast；某个失败要用弹窗/内联呈现时（如商品建档的唯一键冲突、幂等重提），在**请求发出前**把 `presentFailure(err) => boolean` 传给请求（`api/failure.ts` 的 `FailurePresenter`）：返回 `true` = 已呈现（拦截器不再 toast），返回 `false` 或自己抛错 = 回落 toast。为什么必须提前：toast 是响应到达那一 tick 就弹的，业务 `catch` 里才决定「我要弹窗」已经晚了。不变式：`client.ts` 只有一个 `toastError` 出口（`notifyFailure`），新增失败分支必须走它，不许自己弹。
- **`SYSTEM_UNAVAILABLE` 自动重试一次，其余失败不重试（2026-11-03）**：连接池排队超时是**业务开始之前**的失败（一条 SQL 都没发出去、占位行没写），所以 `api/client.ts` 见到该码会在 `min(details.retryAfterMs, 1200ms)` 后自动重发一次，第二次失败才走失败呈现（`presentFailure` / toast）；等待上限与「只试一次」两个常量在 `api/retry.ts`（`unavailableRetryWait`）。**`SYSTEM_REQUEST_TIMEOUT`（预算耗尽 / 语句被取消）绝不能自动重试**——业务可能已经写了半截，重试就是一次重复提交。判断标准是「业务有没有开始」，不是「错误码好不好看」。
- **错误兜底分三层，别在第四处重复**：
  1. 渲染期白屏 → `components/layout/AppErrorBoundary.vue`（`onErrorCaptured`）显示 NResult 错误页；
  2. 其余运行时异常（生命周期、事件处理器、定时器、原生监听器）→ `main.ts` 接线 `app.config.errorHandler` + `window.unhandledrejection` + `window.error`，统一进 `utils/global-errors.ts`（落结构化日志 + 弹一句 `GENERIC_ERROR_TEXT`，同文案 3 秒内只弹一次防渲染循环刷屏）；
  3. 请求失败 → `api/client.ts` 拦截器弹 `toastError`，**并且**给 `RequestError` 打 `handled = true`——全局兜底按该标记跳过，否则同一次请求弹两遍。新增错误出口时先判 `handled`，不要自己判断错误类型。
- **发版后旧标签页点菜单 → chunk 404 → 白屏**：三处入口全部接到 `utils/chunk-reload.ts`——`router.onError`（懒路由加载失败）、`window.vite:preloadError`（**必须 `preventDefault()`**，否则 Vite 重抛同一错误）、以及被兜底层识别出的同类错误；处置 = `sessionStorage` 闸门（`butler-chunk-reload-at`，15 秒窗口）内首次整页重载一次自愈，窗口内再失败改为提示 `STALE_ASSET_TEXT` 让用户 Ctrl+F5（防刷新死循环）。识别谓词 `isChunkLoadError()` 收 5 条浏览器原话，新增判定加进该函数、不要在调用点散写字符串匹配。

## 金额与日期

- **金额展示**：统一 `money()`（`utils/format.ts`，两位小数 + 千分位；空值显示 —）。
- **金额/数量输入**：一律 `MoneyInput`（字符串受控、出参恒 string、空即 `''`）——输入期净化（全角数字/千分位逗号/杂字符收敛为打字中间态并 nextTick 强制回写原生 input，DOM 与状态永不失同步）；失焦归一（half-up 舍入 → min/max 钳制 → -0 归一；`'-'`/`'.'` 中间态归空串，全程不抛异常）；聚焦全选（地址栏模式，支持替换型直改，非法 min/max 忽略钳制）。`n-input-number` 的 number 值违反 strict string 契约，禁用。
- **定位**：`MoneyInput` = 表单单格金额输入；开单/明细录入一律 ProTable（entry 形态）。
- **纯逻辑归位**：`utils/money-input.ts`（框架无关纯函数，按 `structure.md` 落 utils）；组件本体在 `components/ui/MoneyInput.vue` 平铺。
- **前端金额计算**：一律经 `utils/money.ts`（@butler/money-core 的宽容展示适配层）——Decimal 实例与折扣率常量唯一来源在内核，页面禁止散写金额算术（见 `money.md`）；大写金额转换工具函数供送货单打印。
- **日期**：展示走 dayjs 工具；**选择器用 NDatePicker 的 `formatted-value` + `value-format="yyyy-MM-dd"`**——naive 的格式 token 是 date-fns 风格（小写 `yyyy`），与 dayjs 的 `YYYY-MM-DD` 不同，写错不报错但值错。

## 组件复用

- **列表页骨架**：搜索区 + 表格 + 分页的模式复用 `components/shells/MasterDataPage.vue` 等通用件；动作带语义固定为**主操作（新建/批量）在 `#toolbar` 左、刷新/导出在 `#toolbar-right` 右**（B5 已全量归一）。
- **打印/导出**：打印一律独立组件，不复用页面布局；导出唯一落盘层是 `utils/export-xlsx.ts` 的 `downloadXlsx(aoa, filename, sheetName)`（**async**，内部惰性 `await import('xlsx')`，调用方必须 `await`；页面禁止各自复制一份包装）。**「导出当前筛选全量」不得页面内联分页循环**：`utils/collect-pages.ts` 的 `collectAllPages(fetchPage, pageSize)` 统一拉全量（先拉第 1 页判空/超限，`EXPORT_ROW_LIMIT = 5000` 内不超限才续拉；`status` / `total` / `rows` / `first` 四字段），`composables/use-list-export.ts` 的 `useListExport()` 提供 `exporting` 态、重复点击防护、`visibleColumns()`（自动滤掉 `actions` 列）与 `runExport()`；组 AOA 用 `exportRowsToXlsx()`。分页上限常量取契约包 `PAGE_SIZE_MAX / PAGE_SIZE_DEFAULT`，禁止散写 100/20。
- **搜索框**：统一 `components/ui/SearchInput.vue` 的 `<search-input v-model:value>`——默认按钮形态（NInputGroup 拼接主色"搜索"按钮，点击与回车等效，用于"草稿 + 按钮应用"制搜索页）；即输即搜 / 内联小搜索显式传 `:search-button="false"` 退回放大镜图标形态（clearable × 在图标左侧）。宽度经 class/style 透传；防抖与 `@update:value="() => setPage(1)"` 翻页复位由页面接线；页面禁止裸写 NInput 做搜索。
- **字段行**：统一 `components/ui/field-row/FieldRow.vue` 的 `<field-row label label-width align>`——纯布局基元不预设字号/颜色（排版语义由调用方 class 自带，输入行与账单金额展示行同用）；`label-width` number 按 px / string 原样 / 缺省自然宽（同组行传同值，金额列才竖向对齐；超宽截断且 title 供全文）；`align` center 默认 / baseline 大数字行 / start 多行内容；槽位子项 8px 横排可换行。语义契约见 `components/ui/field-row/README.md`（canonical）。
- **弹窗表单**：统一 `components/ui/ModalForm.vue` 的 `<modal-form>`——受控 `show` + `title/width`，传 `model` 才渲染 NForm 并在确认前校验（失败保持弹窗），默认取消/确认 footer（`loading` / `confirmText`），关闭动画标题由壳缓存；`hint` / `footer` 插槽扩展。样板：盘点建单、用户新增/编辑/重置密码、分类编辑。
- **日期区间**：统一 `components/ui/DateRangeFilter.vue` 的 `<date-range-filter>`——`label` 可选（传了才套 `field-row`），默认 260px，统一 `formatted-value` 与两个日期格式（坑⑳）；快捷项/复选框等附加控件走默认插槽；选择/清空后的 `setPage(1)` 由页面在 `@update:value` 接线。
- **行操作列**：统一 `components/ui/RowActions.vue` 的 `<row-actions :actions :more @more-select>`——`actions` 声明 `label/show/disabled/title/onClick`；`more` 直接透传 NDropdown options（保留函数式 label），只外抛 key；壳统一 text/primary/small 与 `@click.stop`。
- **单据详情页**：统一 `components/shells/DocDetailShell.vue` 的 `<doc-detail-shell>`——`loading/error/backPath/actionsVisible` + `header/items/amount/extra/actions` 五槽；三段间距、分割线、错误/加载态、9 行封顶都在壳内，页面只供内容与按钮条件。
- **明细底窗**：统一 `pages/sale/panes/DocItemsPane.vue` 的 `<doc-items-pane>`——`orderId/open/caption/columns/data/loading/summary/initialLoading`；面板 chrome、拖高、收起 tab、高度机构在壳内，页面只做查询与合计（槽位可按列降档）。
- **图表**：ECharts（vue-echarts + echarts/core 按需注册），仅用于仪表盘趋势图——只注册用到的 chart/components/renderer；**必须落在 `pages/dashboard/TrendChart.vue` 并只用 `defineAsyncComponent` 引入**（echarts 508 kB，静态引入会让落地页首屏多背 172 kB gzip；加图表按同法新建组件，别往页面里塞 `use([...])`）。

## 表单

- **基础**：naive NForm/NFormItem（`:model` + `:rules`，提交前 `formRef.validate()`，reject 即校验失败保持弹窗）；规则与后端 zod schema 保持一致（人肉对照，**后端为准**）。
- **明细行录入**：走 ProTable（entry/display），不再用"表单 + 逐行 NFormItem"承载明细——表格统一后全仓已无逐行 `:model="item"` 用法。
- **筛选下拉的"无筛选"态**：一律显式"全部"选项（value `'all'`，查询构建出口折叠为 undefined——样板 sale/List 业务员与开票、product/List 品牌库存状态），禁"不限"占位符 + clearable（空态语义要可见可点）；远程搜索型选择器例外（如客户——选项区被搜索结果占据），保留"全部××"占位 + allow-clear。

## 页签栏与 KeepAlive

- **机制**：`components/layout/tabbar/AppTabBar.vue` + `store/tabbar.ts`（localStorage key `butler-tabbar`，只持久化 tabs）——打开页面即建签（身份 = fullPath）、已开跳转、按签保活（KeepAlive include 随签增删）、可拖拽换位（首页钉首位）、右键卡片（关闭当前/其他/全部）。
- **关闭激活签 = MRU**：跳转目标 = 访问序里最近的幸存签（从哪来回哪去——位置邻接会把人丢进无关上下文）；访问序是内存态不持久化（刷新后由路由同步重建），空序退化位置邻接（右 → 左）→ 调用方兜底首页；关闭后台签激活不动。数据新鲜度由 vue-query 层解决（写后按模块失效 + 切回页签重拉），状态复位走关签重开。
- **新增路由页两件套**：①路由 `name` 全局唯一（同名会顶掉先注册的）+ `meta.title` 页面名（**页面名单一事实源**：页签/侧栏菜单/悬浮卡片/document.title 全从此派生——menu.ts 的 action/plus 不写 label 自动取路由 title；显式 label 仅限入口文案确需不同于页面名的场景，dev 下不一致会告警）；②页面组件 `defineOptions({ name })` = 缓存钥匙（默认取路由 name；同一组件挂多条路由时各路由用 `meta.cacheName` 指向它）。缺 ② 页面可开但不保活。隐藏页签用 `meta.hideTab`（/dev 演示页在用）。
- **页签归一 `meta.tabKey`**：声明了 tabKey 的路由（编辑商品/客户、销售开单）以 tabKey 为页签身份与 KeepAlive 渲染键（`tabKey ?? fullPath`）——同键换参数 = **原位替换内容不裂签**；组件须自行 watch 路由参数重装载（样板 `pages/product/form/use-product-form.ts` 的 loadFor），换单前有未保存修改走 `onBeforeRouteUpdate` 确认（样板 `pages/product/Form.vue`）。只读详情页**不声明** tabKey（fullPath 多签保留，对比场景成立）。
- **启动期校正持久化签**：`localStorage` 里的 `tabs[].cacheName` 是建签当时的**快照**，页面改名（路由 name / `meta.cacheName` / 组件 `defineOptions.name`）后老签指向不存在的组件名 —— 页面照常打开、但进不了 KeepAlive `:include`，切走再回来输入全丢且零报错。`App.vue` setup 内同步调 `useTabbarStore().reconcileTabs(router)`（早于首屏渲染）按当前路由表重算 cacheName/title/tabKey、丢弃路由表里已不存在的路径（判据「命中链为空 或 解析后 fullPath 与记录不一致」，catch-all 会把它解析成 `/`）、同 tabKey/同 fullPath 去重；`openTab` 的归一签分支同时刷新 cacheName/title（否则同一会话内改名仍不保活）。规则在 `store/tabbar-reconcile.ts`（纯函数，`tabbar-reconcile.test.ts` 覆盖四种失效形态）。

## 表格

- **一律 ProTable**：`components/ui/pro-table` 的 `<pro-table>`（TanStack Table v9 headless + 自有皮肤），**双形态** `mode='display'`（默认，数据表格）/ `mode="entry"`（开单表格：键盘流/候选层/校验标记/fixedRows）；只读文书 / mini 表走 display 最小配置。**canonical 文档 = `client/src/components/ui/pro-table/README.md`**（分层/状态桥/列工程/持久化/样式规格/接入契约）；演示页 `/dev/pro-table`（**仅 dev 注册**，生产包不产出该 chunk），护栏 `pnpm e2e pro-table`。
- **分页**：一律 `v-model:page/page-size` + `{ mode: 'remote', total }`（服务端）或 `{ mode: 'local', pageSize }`（客户端切片）；**服务端分页必须同时传 `remote`**，否则本地再切一刀。默认页大小与选择器档位取 `utils/pagination.ts` 的 `DEFAULT_PAGE_SIZE` / `PAGE_SIZE_OPTIONS`（源自契约包 `PAGE_SIZE_DEFAULT / PAGE_SIZE_MAX`），**禁止散写 20/100 或裸数组 `[10, 20, 50, 100]`**——契约收紧后裸档位会给出服务端必拒的值（400）。**页码必须回收**：服务端分页页用 `usePagination().clampTo(total)`（`watch` 该页 total）把越界页拉回，否则删空末页会停在空页——表里 0 行、页脚仍写「共 N 条」（ProTable 只在每页条数变化时回第 1 页，不反推页码）；新建成功且列表升序时还要 `setPage(pageCount(total + 1))` 跳到末页，否则新行落在末页、用户停在第 1 页会以为没保存。`clampTo` 目前品牌页与 `MasterDataPage`（单位/分类）已接，其他列表页逐页接入时一并补。
- **抽屉/浮层里的表格查询**：同一组件被不同主体复用（如按档案 id 切换的明细抽屉）时，`placeholderData` 不能直接写 `(prev) => prev`——换主体会把上一个主体的行和计数顶在第一帧，用户读到的就是「这条档案的引用」。必须按主体 id 隔离：`(prev, prevQuery) => prevQuery?.queryKey?.[3] === id.value ? prev : undefined`（queryKey 里 id 的位置要在注释里写明，它不参与类型检查）；同时标题在无数据时显示「…」而不是 `?? 0`（换主体瞬间报 0 会被读成「没有商品引用它」）。关键字检索同样要过 `useDebounced`，且 `watch` 的是**防抖值**而非原始值，否则一次输入会拆成「旧词 + 新词」两次请求。护栏：Playwright 用 `page.route` 注入 900ms 延迟，断言切换主体首帧不含上一主体的行与计数。
- **列表查询参数**：分页/日期窗/空串三件机械转换走 `utils/list-query.ts` 的 `pageParams()` / `dateWindowParams()` / `optionalText()`；**字段映射仍写在各页 `listQueryParams`**（各页筛选项本就不同，硬合并成万能工厂是假抽象）。列表查询与导出必须共用同一个 `listQueryParams`，不许各写一套。搜索无命中的引导文案统一取 `utils/empty-hint.ts` 的 `EMPTY_SEARCH_HINT`（`e2e/pro-table.spec.ts` 有断言直读这句，改文案须同步护栏）。
- **自定义格**：一律 `slot` 列 + 模板 slot（`cellRendererFn`/`gridOptions`/`apiRef` 等旧通道已无；样例 `pages/product/List.vue` 的操作列/状态列/改价格）。
- **行内色与对齐**：正负数/状态色用语义 token（`--bp-success/--bp-warning/--bp-error` → `text-success` 等工具类，与 NTag type 同源）；数字列右对齐 + `tabular-nums`、表头 500 字重、空值降噪"—"。token 刻度见 `tailwind.md`。**单据状态 → 标签色的映射唯一来源是 `utils/status-color.ts`**（`SALES/PAYMENT/PURCHASE/STOCKTAKE_STATUS_COLOR` + `statusTag(value, colors, names)` 出 `{ type, text }`），页面禁止再写 `const STATUS_COLOR = {...}`；色调属纯前端观感、不上 wire，故不进契约包。
- **图标**：一律 `<ui-icon name="..." :size="n" />`（注册表 `components/ui/ui-icon/icons.ts`，禁止直接 import lucide）。
- **开单页键盘流**：搜索格回车 = 选中首个结果填充行 → 焦点跳数量框可直改，全程可不碰鼠标；异步候选未高亮时的"回车选首条"兜底见 `../pitfalls.md` ⑭。
- **打印表豁免**：打印视图保留原生 table（物理墨/黑框/mm 规则不同）。
