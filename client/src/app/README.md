# 应用骨架层（canonical）

两层边界：**数据层**（route-defs / nav-types / nav-actions / nav-registry / nav-selectors，零 vue-router 与 naive 依赖，纯数据 + 纯函数，node:test 直测）与**装配层**（router.ts 路由工厂 + `components/layout/sidebar/` 导航壳）。RouteKey 是全系统唯一导航标识符：路由 `name`、`router.push` 参数、页签 key 全是它。导航节点 key 全局唯一（入口 key / 分区 key / live route / reserved key 共用同一命名空间）；非路由成员永不成为导航目标。

## 数据层

- `route-defs.ts` 路由事实表：`ROUTE_DEFS: RouteKey → { path, title }`，**显示名单源**。只收可导航路由；详情/编辑类非导航路由在 `router.ts` 显式追加，带 `meta.activeNav` 指回所属列表项。
- `nav-types.ts` 导航模型：`NavEntry = NavEntryDirect | NavEntryLeaf | NavEntryGroup`（判别字段 `kind`），`NavPage = NavPageLive | NavPageReserved`（判别字段 `kind`）。direct 直接带 `route`（点击直达、无面板，首页用）；leaf 直接带 `page`（单页入口面板）；group 带非空 `sections`（section 带非空 `pages`）；live 页只有 `route`（标题恒取 `ROUTE_DEFS[route].title`，无 label 防漂移），reserved 页带 `key/label` 且类型上不允许 `quickAdd`；`badge` 只声明 `NavBadgeToken` 槽位，数量由运行时 map 注入。
- `nav-actions.ts` 快捷操作：`NavActionId` 闭合联合 + `NavActionHandlers = Record<NavActionId, () => void>` + `runNavAction`。页面只挂 token，路由跳转/弹窗由壳层注册的 handler 决定。
- `nav-registry.ts` 导航事实表：`NAV_ENTRIES` 有序树，数组顺序即展示顺序；首页为 direct 入口（key `home` → RouteKey `Home`，path `/home`，title 首页）；`assertNavRegistry()` 启动 fail-fast（main.ts 调用）守类型保证不了的约束——全树 key 全局唯一、每个 RouteKey 在 direct 入口或页面树中恰好挂载一次、entry/section/pages 非空、title/label 非空、预留页不挂快捷操作、badge/action token 合法。
- `nav-selectors.ts` 纯查询：`entryPages`（只返回面板页面，direct 为空）、`pageKeyOf`、`pageTitle`、`badgeCountOf`（非正数/缺失返回 undefined）、`findEntryKeyByRoute`（覆盖 direct 与面板页面，纯查询备用）。

## 装配层：侧栏壳（components/layout/sidebar/）

- `SidebarNav.vue`：壳入口，挂在 `AppLayout` 与 `<main>` 平级；根容器 `relative flex h-full shrink-0`，轨道宽度消费 `w-sidebar`（layout token 104px），浮层面板 `absolute left-full ml-2`（距轨道 8px）相对根展开；接数据层、路由导航、`useNavBadges()` 运行时计数与 action handler 注册。
- `SidebarRail.vue` / `SidebarRailItem.vue`：纯展示轨道与按钮；向上抛 `preview` / `leave` / `activate`。
- `SidebarFlyoutPanel.vue` / `SidebarPanelSection.vue` / `SidebarPanelItem.vue`：浮层卡片、分区列表、页面行（含 `AppIconButton` 加号、预留禁用态、badge 角标）；只向上抛 `navigate` / `quick-add`，不碰 router。
- `use-sidebar-nav.ts`：状态机——`hoverKey` 负责轨道 hover 高亮，`panelEntry` 只对 leaf/group 有值并驱动浮层；**没有模块选中/路由高亮态**：轨道默认无高亮，仅 hover/focus 预览期间高亮，direct 入口只高亮不开面板。面板已开时悬停其他轨道项需停留 160ms（`motion.sidebarPanelSwitch`）才切换，避免斜向轨迹经过中间项误切；未开立即开、focus/点击立即切。面板纵向跟随悬停项居中，上下各留 `layout.sidebarPanelMargin`（12px，允许覆盖 header/tabbar）；Esc / focusout / 路由变化关门。
- 交互口径：direct 入口（首页）点击直达 `router.push({ name: route })`、无面板；叶子入口点击直达其唯一 live 页，hover 弹单页面板；分组入口点击展开面板；面板页点击 `router.push({ name: route })` 后收起；快捷新增走 `runNavAction` 后收起；预留页 disabled。旧 naive 侧栏、`stores/layout.ts` 折叠态与 `nav-adapter`（naive 菜单适配）已退役。

## 扩展剧本：新增页面 / 导航

1. 新增可导航页：`route-defs.ts` 加 path/title → 对应 entry/section 加 `{ kind: 'live', route }` → `router.ts` 的 `pageComponents` 接真实组件（此前兜底 Placeholder）。
2. 新增规划中页：对应 section 加 `{ kind: 'reserved', key, label }`；转正时补 route-def 并换成 live 节点、删 reserved key。
3. 新增分区：在 group 的 `sections` 加一项；单页入口升级为分组时 entry 从 leaf 改为 group。
4. 新增顶级入口：`NAV_ENTRIES` 加一条（direct 无面板直达 / leaf 单页面板 / group 多分区面板）；图标先进 AppIcon 注册表（`IconName` 编译期闭合）。
5. 新增快捷操作：`NavActionId` 加 token → `SidebarNav.vue` 注册 handler（Record 穷尽）→ 页面挂 `quickAdd`。
6. 新增徽标：`NAV_BADGE_TOKENS` 加 token → `use-nav-badges.ts` 提供对应计数 → 页面挂 `badge`（当前无真实库存预警数据源，provider 返回空映射，不造假计数）。
7. 仅非导航页（详情/编辑/打印）：不进 `NAV_ENTRIES`；`router.ts` 追加路由并经 `meta.activeNav` 指回列表 RouteKey。

## 布局契约（AppLayout）

布局容器不滚动：AppLayout 的 `<main>` 是 `flex` 有界区（无 overflow），滚动由页面根自持——页面根 = `flex-1 min-h-0` 的岛、内部滚动区自管。侧栏壳自身不参与滚动。

## 页面与 KeepAlive 契约

- 缓存钥匙 `cacheName = meta.cacheName ?? 路由 name`，必须等于页面组件 `defineOptions({ name })` 的 name——缺一不缓存（KeepAlive `:include` 数据源 = 开启页签集合的 cacheName 去重）。同一组件挂多条路由时各路由 name 唯一、`meta.cacheName` 指向组件名。
- `meta.tabKey` 归一签（legacy 2026-10-09 定稿）：同键路由共享一个页签与一个 KeepAlive 实例，换路由参数 = 原位替换内容不新开签；组件须自行响应路由参数变化重装载。
- `meta.hideTab`：不入页签、不入 KeepAlive 缓存（/dev 演示页等工具路由）。
