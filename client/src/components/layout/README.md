# layout 组件（AppLayout / SidebarNav）

主布局壳 + 侧边导航。现处于**展开态单态**阶段：折叠态（80px 图标+文字瓦片轨 + 右侧悬浮层）已定稿未实现，`nav-registry` 的 `NavItem` 结构与组件接口已为其预留，落折叠态时不得改注册表结构。

## 数据流（三层，改导航只动第一层）

```
src/app/routes.ts        结构层：ROUTE_DEFS 独占 path/title，导出 RouteKey 类型
src/app/nav-registry.ts  呈现层：NAV_GROUPS（组顺序=域槽位表）+ NAV_ITEMS（扁平项）
src/components/layout/   渲染层：SidebarNav / AppLayout，选中态由路由驱动，无本地选中状态
```

- registry 引用 route **name**（`RouteKey`），不写 path 字符串；router 删路由而 registry 未删 → typecheck 红。
- live / reserved 判别联合：live 必填 label+route+icon；reserved 只有 label+group（占槽不渲染）。
- 图标走闭合集合 `nav-icons.ts`（`IconKey` 字面量联合 + 穷举 `Record`），新图标先入集合再引用。
- badge 走 token（`useNavBadges` 的 `BadgeToken`），**值必须与首页待办同接口同源**；当前 `DEMO_BADGES` 为静态占位，接 API 层时替换为 vue-query。
- 模块加载时跑 `assertNavRegistry()`（key/route 唯一、引用完整、图标与 badge token 在册），不变量另有 `nav-registry.test.ts` 护栏。

## 展开态视觉规格（全部 token 化，防膨胀规则见下）

- 宽 **208px 固定**（4px 网格），`bg-surface` 白底 + 右缘 1px `border-divider`；内容区自行 absorb 视口变化，侧栏不随视口伸缩。
- 品牌区 48px；CTA「销售开单」184px 全宽实心 primary；组标题行 24px `text-11` `text-secondary`；导航行 32px `text-13` 图标 16px。
- 选中 = `bg-primary-bg` + `text-primary-text` + 500 字重（不加左指示条）；hover = `bg-surface-hover` 不换字色。
- badge：16px 高 chip，`bg-error` 白字 mono，>99 显示 99+，为 0 不渲染。
- 导航标签 ≤6 字、badge 只放 ≤99+ 计数（金额/百分比禁止上侧栏）——守住这两条 208 永远够用。

## 域槽位表（组顺序即槽位顺序，新页面对号入座，禁插队重排）

| # | 组 | 现有 | 预留 |
|---|---|---|---|
| 1 | 经营（无标签） | 仪表盘、实时库存 | 报表统计（模块回归处） |
| 2 | 销售 | 销售单列表、销售退货 | POS/零售 |
| 3 | 档案 | 商品、品牌、单位、客户 | 价格策略 |
| 4 | 记录 | 出入库流水 | — |
| 5 | 采购 | —（纯预留槽，零 live 项不渲染） | 供应商、采购单、采购退货 |
| 6 | 资金 | —（未登记，回归时先加组） | 收款单、客户对账 |
| 7 | 系统（footer 沉底） | 用户管理、操作日志 | — |

## 增长阈值（触发才动，禁止提前实现）

| 触发 | 动作 |
|---|---|
| 单组 live 项 > 8 | 拆组或下沉页面内左栏（先例：商品管理分类面板） |
| 总项数撑破视口 | 导航区内部滚动（CTA/footer 钉住） |
| 总项数 > 30 | 该组升级手风琴形态（`collapsibleGroups` 开关，实现时只动 SidebarNav） |
| 任何规模 | Ctrl+K 命令面板为终极吸收器，直接消费 NAV_ITEMS 扁平结构 |

## 待办（按需求文档主布局补齐）

顶栏（用户区）与页签栏（fullPath 多开）未建，属独立组件；动态单据页（`/sale/detail/:id`）页签标题走 route.meta，**不走 registry**——registry 只管静态导航，防配置垃圾场。
