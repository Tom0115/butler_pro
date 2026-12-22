# 应用骨架层（canonical）

两层边界：**数据层**（route-manifest / route-validation / route-records / route-guards / login-route / nav/（types / actions / action-handlers / validation / registry / selectors），纯数据 + 纯函数，零 vue-router 运行时与 naive 依赖，node:test 直测）与**装配层**（router.ts + `components/layout/sidebar/` 导航壳）。`NavRouteName` 是全系统唯一导航标识符：路由 `name`、`router.push` 参数、页签 key 全是它；`AppRouteName` 覆盖全部页面路由，`HiddenRouteName` 表示非导航路由。导航节点 key 全局唯一（入口 key / 分区 key / 路由 key 共用同一命名空间）；非路由成员永不成为导航目标。

## 数据层

- `route-manifest.ts` 唯一路由清单：`APP_ROUTES: AppRouteName → { kind, path, title, component, affix?, tabKey?, hideTab?, cacheName? }`。`kind` 取 `nav` 或 `hidden`；页面组件懒加载器随条目登记，不再有独立组件映射表。`NAV_ROUTE_NAMES` 与 `HOME_ROUTE_KEY` 从清单派生；首页条目带 `affix: true`；隐藏路由用于编辑/演示等不进侧栏的页面（`ProductBrandEdit` 带 `tabKey`，`DevTableDemo` 带 `hideTab: true`）。
- `route-validation.ts` 纯校验：`validateRoutes(routes, options)` 返回问题列表，`assertRoutes(routes, options)` 失败即抛。规则覆盖非空且无首尾空白的标题、规范站内路径、全表路径唯一、组件加载器、`kind`、页签键规范/全局唯一/不与（其他）路由名及保留名撞名、隐藏页签冲突、隐藏路由禁止固定页签、导航路由禁止隐藏页签、缓存名规范、系统保留路由名/路径冲突、首页存在且为导航固定页签。校验器不 import 生产表，`router.ts` 在创建 router 前用 `assertRoutes(APP_ROUTES, ...)` fail-fast。
- `route-records.ts` 纯构建：`buildRouteMeta` 单点把条目拼成 `RouteMeta`（只写实际声明的字段）；`buildRouterRoutes({ layoutComponent, login })` 生成登录路由、布局子路由、根重定向与 catch-all。布局组件与登录加载器由装配层注入，保证数据层可在 node:test 直接测试。
- `route-guards.ts` 纯认证决策：`decideAuthNavigation(snapshot, input)` 与 `decideAuthAfterProbe(snapshot, input, probeFailed)` 只返回 `allow / probe-session / login / home / path` 决策；不读 store，不碰 vue-router。`router.ts` 负责读 auth 快照、按决策 `ensureSession` 并转换为路由目标。
- `login-route.ts`：`LOGIN_ROUTE_NAME` / `LOGIN_PATH` / `LOGIN_TITLE` 与 `sanitizeLoginRedirect`；登录路由由装配层显式注入，并作为保留路由传给 `assertRoutes`。
- `nav/types.ts` 导航模型：`NavEntry = NavEntryDirect | NavEntryLeaf | NavEntryGroup`（判别字段 `kind`），`NavPage = { route, badge?, quickAdd? }`（`route` 限 `NavRouteName`，标题恒取 `APP_ROUTES[route].title`，无 label 防漂移）；`isNavBadgeToken` 提供 badge token 运行时类型守卫。direct 直接带 `route`（点击直达、无面板，首页用）；leaf 直接带 `page`（单页入口面板）；group 带非空 `sections`（section 带非空 `pages`）；`badge` 只声明 `NavBadgeToken` 槽位，数量由运行时 map 注入。导航树不放未实现占位页——未建路由/页面的入口不进 `NAV_ENTRIES`。
- `nav/actions.ts` 快捷操作：`NavActionId` 闭合联合 + `NavActionHandler = () => void`（同步契约）+ `isNavActionId` 类型守卫 + `NavActionHandlers = Record<NavActionId, NavActionHandler>` + `runNavAction`（仅查表调用，缺失 handler 抛错）。页面只挂 token。
- `nav/action-handlers.ts` 纯装配工厂 `createNavActionHandlers({ navigate, notify, onError? })`（Record 穷尽保每个 token 有实现；每个 handler 注册时包同步守卫：返回 thenable 时不抛出、rejection 转发给 `onError`，缺省 `console.error`）；`composables/nav/use-nav-actions.ts` 注入 router/message（`router.push` 的 `NavigationFailure` 静默、其余错误 `console.error`），壳层只调 `useNavActions()`。
- `nav/validation.ts` 导航结构校验：`validateNavRegistry(entries, navRoutes)` 返回 `{ code, message }[]`（重复/缺失 key、未知或非导航/重复/漏挂路由、空结构、未知 token 等）；`nav/registry.ts` 的 `assertNavRegistry()` 传入 `NAV_ROUTE_NAMES` 做启动 fail-fast 包装。route-manifest 自身合法性由 `route-validation.ts` 负责。
- `nav/registry.ts` 导航事实表：`NAV_ENTRIES` 以 `as const satisfies readonly NavEntry[]` 保留字面量，数组顺序即展示顺序；首页为 direct 入口（key `home` → NavRouteName `Home`，path `/home`，title 首页）。
- `nav/selectors.ts` 纯查询：`findEntryByKey`、`findPanelByKey`（仅 leaf/group 返回面板入口，direct 与未命中返回 null）、`pageTitle`（从 `APP_ROUTES` 取显示名）、`badgeCountOf`（仅正安全整数，其余返回 undefined）。

## 装配层：路由与侧栏壳

- `router.ts` 只做编排：先执行 `assertRoutes(APP_ROUTES, { reservedRoutes: [Login], homeRouteName: HOME_ROUTE_KEY })` 与 `assertNavRegistry()`，再 `createRouter` 并传入 `buildRouterRoutes` 结果。导航行为集中为单个 `beforeEach` 管线，顺序显式固定：`sweepDiscardDialog()` → 认证决策（需要时 `ensureSession` 后复核）→ `tabReplacementTargetOf` + `confirmTabDiscard`。`afterEach` 仅在导航成功时同步 `document.title`（`TITLE_SUFFIX` 常量）与 `openTab`；没有第二处路由表或 meta 拼装。
- `SidebarNav.vue`：壳入口，挂在 `AppLayout` 与 `<main>` 平级；根容器 `relative flex h-full shrink-0`，轨道宽度消费 `w-sidebar`（layout token 104px），浮层面板 `absolute left-full ml-sidebar-panel-gap`（距轨道 8px）相对根展开；接数据层、路由导航、`useNavBadges()` 运行时计数与 action handler 注册。
- `SidebarRail.vue` / `SidebarRailItem.vue`：纯展示轨道与按钮；向上抛 `preview` / `leave` / `activate`。
- `SidebarFlyoutPanel.vue` / `SidebarPanelSection.vue` / `SidebarPanelItem.vue`：浮层卡片、分区列表、页面行（含 `AppIconButton` 加号、badge 角标，全部可点击）；只向上抛 `navigate` / `quick-add`，不碰 router。
- `use-sidebar-nav.ts`：状态机——`hoverKey` 负责轨道 hover 高亮，`panelEntry` 由 `findPanelByKey` 得出（只对 leaf/group 有值）并驱动浮层；**没有模块选中/路由高亮态**：轨道默认无高亮，仅 hover/focus 预览期间高亮，direct 入口只高亮不开面板；hover/focus/点击均立即切换。面板纵向跟随悬停项居中，上下各留 `layout.sidebarPanelMargin`（12px，允许覆盖 header/tabbar）；Esc / focusout / 路由变化关门。
- 交互口径：direct 入口（首页）点击直达 `router.push({ name: route })`、无面板；叶子入口点击直达其唯一 live 页，hover 弹单页面板；分组入口点击展开面板；面板页点击 `router.push({ name: route })` 后收起；快捷新增走 `runNavAction` 后收起。旧 naive 侧栏、`stores/layout.ts` 折叠态与 `nav-adapter`（naive 菜单适配）已退役。

## 扩展剧本：新增页面 / 导航

1. 新增可导航页：在 `route-manifest.ts` 的 `APP_ROUTES` 加一条 `kind: 'nav'` 条目（path/title/component）→ 在 `NAV_ENTRIES` 对应 entry/section 加 `{ route }`（启动校验保证恰好挂一次）。
2. 新增分区：在 group 的 `sections` 加一项；单页入口升级为分组时 entry 从 leaf 改为 group。
3. 新增顶级入口：`NAV_ENTRIES` 加一条（direct 无面板直达 / leaf 单页面板 / group 多分区面板）；图标先进 AppIcon 注册表（`IconName` 编译期闭合）。未实现入口不放占位，等路由与页面就绪再加。
4. 新增快捷操作：`NavActionId` 加 token → `app/nav/action-handlers.ts` 注册 handler（Record 穷尽）→ 页面挂 `quickAdd`。
5. 新增徽标：`NAV_BADGE_TOKENS` 加 token → `use-nav-badges.ts` 提供对应计数 → 页面挂 `badge`（当前无真实库存预警数据源，provider 返回空映射，不造假计数）。
6. 仅非导航页（详情/编辑/打印/工具页）：只改 `route-manifest.ts`，加一条 `kind: 'hidden'` 条目（path/title/component，按需带 `tabKey` 或 `hideTab: true`）；不进 `NAV_ENTRIES`，不需要改 router，路径/页签键冲突由启动断言拦截。

## 布局契约（AppLayout）

布局容器不滚动：AppLayout 的 `<main>` 是 `flex` 有界区（无 overflow），滚动由页面根自持——页面根 = `flex-1 min-h-0` 的岛、内部滚动区自管。侧栏壳自身不参与滚动。

## 页面与 KeepAlive 契约

- 缓存钥匙 `cacheName = meta.cacheName ?? 路由 name`，必须等于页面组件 `defineOptions({ name })` 的 name——缺一不缓存（KeepAlive `:include` 数据源 = 开启页签集合的 cacheName 去重）。同一组件挂多条路由时各路由 name 唯一、`meta.cacheName` 指向组件名。
- `meta.tabKey` 归一签（legacy 2026-10-09 定稿）：同键路由共享一个页签与一个 KeepAlive 实例，换路由参数 = 原位替换内容不新开签；组件须自行响应路由参数变化重装载。
- `meta.hideTab`：不入页签、不入 KeepAlive 缓存（/dev 演示页等工具路由）。
