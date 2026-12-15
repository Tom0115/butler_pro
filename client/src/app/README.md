# 应用骨架层（canonical）

两层边界：**数据层**（route-defs / nav-registry，零 vue-router 与 naive 依赖，纯数据 + 纯函数，node:test 直测）与**装配层**（router.ts 路由工厂、nav-adapter 唯一 naive 菜单适配）。RouteKey 是全系统唯一导航标识符：路由 `name`、n-menu 的 `key`、高亮 `value`、`router.push` 参数、页签 key 全是它。菜单 key 空间全局唯一（父菜单 key / reserved key / RouteKey 共用）；非路由成员（父 key、reserved key）永不成为导航目标——由消费端 `Object.hasOwn(ROUTE_DEFS, key)` 守卫保证，不依赖 naive 对父/disabled 节点的触发行为。

## 数据层

- `route-defs.ts` 路由事实表：`ROUTE_DEFS: RouteKey → { path, title }`，**显示名单源**（每个键必有路由记录与菜单可见面）。只收可导航路由；详情/编辑类非导航路由在 `router.ts` 显式追加，带 `meta.activeNav` 指回所属列表项（缺省高亮自身）。
- `nav-registry.ts` 导航事实表：`NAV_ENTRIES` 有序树，判别联合——顶层 `NavLeaf`（live 必带图标、显示名恒等于事实表 title，**无 label 字段防漂移**）与 `NavParent`（key/label/icon/children）；`NavChild` 无 children 字段，**两层封顶由类型保证**。reserved 条目无路由、灰置占位。badge 只声明槽位（`badge?: BadgeToken`），数值由运行时 store 提供 map，接入时在消费端经 render-label 呈现。
- `assertNavRegistry()` 只守类型无法保证的两条——菜单 key 全局唯一（父/reserved 是裸 string，可与 RouteKey 碰撞）、子菜单非空；live 路由合法性由 `RouteKey = keyof ROUTE_DEFS` 编译期保证，不设运行时检查。`main.ts` 启动显式调用 fail-fast，单测兜全量（变异验证：重复 key 用例变红）。

## 装配层

- `router.ts` 路由工厂：子路由由 ROUTE_DEFS 派生（path/name/meta.title 一表三用）；`pageComponents: Partial<Record<RouteKey, Component>>` 缺省 Placeholder，真实页面就绪逐键替换（可懒加载）；顶层 catch-all `/:pathMatch(.*)*` 重定向 Dashboard（未知路径不留空白主区）；`afterEach` 同步 `document.title`（有 meta.title 取「页名 · 管家进销存」，否则品牌名）。登录守卫落地时独立成 `guards.ts` 并在 router 上注册，不进本文件。
- `nav-adapter.ts`：纯函数 `toMenuOptions(entries, renderIcon?) → MenuOption[]`，单一 `nodeOption` 构建器处理 NavLeaf|NavChild（`'icon' in node` 类型收窄），reserved → `disabled: true`。图标渲染器注入式——适配层不 import 任何组件/图标，纯数据 node 可测。

## 消费契约（SidebarNav）

`n-menu` 直喂 `:options`，`:value = route.meta.activeNav ?? route.name`，`accordion` 手风琴（同级互斥展开），`@update:value → Object.hasOwn(ROUTE_DEFS, key) 通过才 router.push({ name: key })`。父菜单 key 仅作折叠标识、永不做导航目标。

折叠态由 `stores/layout.ts` 驱动（`sidebarCollapsed` / `toggleSidebar`，会话内状态不持久化）：aside 宽 208px↔64px 过渡、品牌区缩为占位图标、footer 收放按钮（chevrons 方向随态），`n-menu` 吃 `collapsed / collapsed-width / collapsed-icon-size` 三件套，折叠态父组走 naive 浮层子菜单、叶子出 tooltip。

## 布局契约（AppLayout）

布局容器不滚动：AppLayout 的 `<main>` 是 `flex` 有界区（无 overflow），滚动由页面根自持——页面根 = `flex-1 min-h-0` 的岛、内部滚动区自管（对齐 legacy shells 范式）。容器一旦自滚，迁移壳的岛拿不到有界高度（`min-h-0` 失效）、KeepAlive 落地后的按页滚动也随之报废；页面滚出根节点即写成整页滚，属违约。侧栏滚动区（nav）载体 = `n-scrollbar`（主题继承 common.scrollbarColor，与表格/下拉的滚动条语言统一），页面岛的滚动载体在壳层定稿时一并定。

## 扩展剧本：新增页面

1. `route-defs.ts` 加一行 `{ path, title }`
2. `nav-registry.ts` 对应位置加条目（route/icon/group 全编译期受检；新图标先入 AppIcon 注册表）
3. 页面实现就绪时 `router.ts` 的 `pageComponents` 该键替换为（懒加载）组件，此前占位 Placeholder

组内顺序 = 数组顺序；子菜单展开态与手风琴由 n-menu 自管。

## 页面与 KeepAlive 契约（页签落地前先生效）

- 缓存钥匙 `cacheName = meta.cacheName ?? 路由 name`，必须等于页面组件 `defineOptions({ name })` 的 name——缺一不缓存（KeepAlive `:include` 数据源 = 开启页签集合的 cacheName 去重）。同一组件挂多条路由（新增/编辑共用表单）时各路由 name 唯一、`meta.cacheName` 指向组件名。
- `meta.tabKey` 归一签（legacy 2026-10-09 定稿）：同键路由共享一个页签与一个 KeepAlive 实例，换路由参数 = 原位替换内容不新开签——适用编辑/工作台类页面（销售开单、编辑商品）；只读详情页不用（fullPath 多签并行，对比场景成立）。组件须自行响应路由参数变化重装载（watch route 回填）。
- `meta.hideTab`：不入页签、不入 KeepAlive 缓存（/dev 演示页等工具路由）。
- 字段语义定稿自 legacy（frontend.md / store/tabbar.ts），新前端随页签里程碑平移行为；类型已先行，页面从第一行就按契约命名。

## 待建触发器清单（设计已定稿，到点即建不重议）

| 触发器 | 建什么 | 设计要点 |
| --- | --- | --- |
| 第一个详情/编辑/打印页 | route-defs.ts 双表 `EXTRA_ROUTE_DEFS` | `{ path, title, activeNav, layout?: 'app' \| 'bare' }`；键防撞类型 `{ [K in string]: ExtraDef } & { [K in RouteKey]: never }`（编译期拒绝 RouteKey 撞名，已验证可行）；派生 `RouteName` 联合 + `pushName(name)` 类型化导航收口；`assertRouteFacts` 只守全表 path 唯一（类型证明不了的） |
| request 层 + token store | 守卫 + 登录路由 | `/login` 布局外；beforeEach 仅判 token（无权限码口径）；未登录带 `?redirect=` 回跳；启动 me() 隔离成可 mock 单点（坑 71） |
| 第一个真实列表页 | 页签系统 | 平移 legacy tabbar store + reconcileTabs 水合自愈（坑 126）+ KeepAlive include + MRU 关签回跳 + tabGuard（随第一个 tabKey 页落地） |
| request 层里程碑 | 发版白屏防线全家桶 | main.ts 内联 preloadError 闸门原位替换为 legacy `utils/chunk-reload.ts`（node 可测）+ global-errors 家族三接线（router.onError / errorHandler / unhandledrejection） |
| 页签里程碑 | 动态标题 | 详情页页签带实体名 |
| 登录页（第三个消费点出现） | APP_TITLE 单源 | 品牌名现散布 router.ts + SidebarNav 两处，暂不抽 |
