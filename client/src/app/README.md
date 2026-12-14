# 导航数据契约（canonical）

RouteKey 是全系统唯一导航标识符：路由 `name`、n-menu 的 `key`、高亮 `value`、`router.push` 参数、页签 key 全是它。菜单 key 空间全局唯一（父菜单 key / reserved key / RouteKey 共用）。

## 分层

- `route-keys.ts` 路由事实表：`ROUTE_DEFS: key → { path, title }`，**显示名单源**。只收可导航路由；详情/编辑类非导航路由在 `routes.ts` 显式追加，带 `meta.activeNav` 指回所属列表项（缺省高亮自身）。
- `nav-registry.ts` 导航事实表：`NAV_ENTRIES` 有序树，判别联合——顶层 `NavLeaf`（live 必带图标、显示名恒等于事实表 title，**无 label 字段防漂移**）与 `NavParent`（key/label/icon/children）；`NavChild` 无 children 字段，**两层封顶由类型保证**。reserved 条目无路由、灰置占位。
- `to-menu-options.ts` 唯一 naive 耦合点：纯函数 `(entries, renderIcon?) → MenuOption[]`。图标渲染器注入式——适配层不 import 任何组件/图标，纯数据 node 可测；reserved → `disabled: true`。
- badge 只声明槽位（`badge?: BadgeToken`），数值由运行时 store 提供 map，接入时在消费端经 render-label 呈现。

## 消费契约（SidebarNav）

`n-menu` 直喂 `:options`，`:value = route.meta.activeNav ?? route.name`，`accordion` 手风琴（同级互斥展开），`@update:value → router.push({ name: key })`。父菜单 key 仅作折叠标识、永不做导航目标。

## 扩展剧本：新增页面

1. `route-keys.ts` 加一行 `{ path, title }`
2. `nav-registry.ts` 对应位置加条目（route/icon/group 全编译期受检；新图标先入 AppIcon 注册表）
3. 组内顺序 = 数组顺序；子菜单展开态与手风琴由 n-menu 自管

断言 `assertNavRegistry()` 在 `main.ts` 显式调用（key 全局唯一、子菜单非空、live 路由在事实表），单测兜全量。
