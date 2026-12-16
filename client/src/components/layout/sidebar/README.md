# 侧栏壳（canonical）

新侧栏壳拆分为轨道 + 浮层面板两组展示件，由 `SidebarNav.vue` 与 `use-sidebar-nav.ts` 统一编排；消费 `@/app/nav-registry` 与 `@/app/nav-selectors`，不持有本地导航配置。

- `SidebarNav.vue`：壳入口（挂在 `AppLayout`），持有数据接线、路由导航、`use-nav-badges` 运行时计数与 action handler 注册；根 `relative flex h-full shrink-0`，轨道宽 `w-sidebar`，面板 `absolute left-full ml-2`（8px）相对根展开。
- `SidebarRail.vue` / `SidebarRailItem.vue`：轨道视觉与按钮（`AppIcon` 图标 + 两字词）；默认无选中态（不跟路由、无首屏默认、点击后不常驻），仅 hover/focus 预览期间套浅蓝底 + 品牌字高亮，面板收起即恢复默认；direct 入口只高亮、不展开面板。
- `SidebarFlyoutPanel.vue` / `SidebarPanelSection.vue` / `SidebarPanelItem.vue`：浮层卡片（`rounded-overlay` + `shadow-overlay`）、分区标题分组（14px 常规浅灰 + 标题下 1px 分隔线）、页面行（常驻透明、hover `surface-selected` + `primary-text`、预留项 disabled + 规划中 chip、`AppIconButton(size="lg" tone="accent")` 快捷新增）；卡片内容包 `n-scrollbar` 并以 `calc(100vh - 2 * sidebarPanelMargin - 2px)` 限高，极端矮视口内部可滚、上下仍保 12px。
- `use-sidebar-nav.ts`：只有预览态（`hoverKey` 管轨道高亮，`panelEntry` 仅 leaf/group 有值并驱动面板），没有模块选中态；面板已开时进入另一轨道项需停留 `motion.sidebarPanelSwitch`（160ms）才切换（防斜向鼠标轨迹误触），未开时 hover 立即展开，focus/click 立即切换；离开与进入面板 `motion.sidebarPanelClose`（140ms）收起延迟；面板纵向跟随悬停项居中，上下各留 `layout.sidebarPanelMargin`（12px，允许覆盖 header/tabbar）；Esc、focusout、路由变化收起。

## 行为契约

- direct 入口（首页）点击直达 `router.push({ name: route })`，无面板；叶子入口 hover/focus 弹单页面板、点击直达其唯一 live 页；分组入口点击展开面板。
- 面板在线页点击后 `router.push({ name: route })` 并收起；预留页不可点击；快捷新增只上抛 action token，由 `SidebarNav.vue` 的 `NavActionHandlers` 执行后收起。
- 面板仅通过 hover/focus 打开，不默认常驻，不覆盖页签栏；浮层层级走 `z-(--bp-z-dropdown)`。
- 旧 `components/layout/SidebarNav.vue`、`app/nav-adapter.ts`、`stores/layout.ts`（折叠态）已删除；不要再引入第二份导航树或 naive 菜单适配。
