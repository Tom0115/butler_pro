# 页签栏（AppTabBar）

> 页签栏视图拆分 + 自动滚动子系统。状态机、命令层、守卫与 KeepAlive 机制的 canonical 在 `stores/tabbar/README.md` 与 `docs/conventions/frontend.md`「页签栏与 KeepAlive」段；本文件只收视图组织、DOM 契约与滚动子系统的架构与验收。

## 目录

| 文件 | 职责 |
|---|---|
| AppTabBar.vue | 容器（挂 AppLayout）：组合 TabbarStrip + 刷新按钮 + n-dropdown；唯一持有 router、commands 与右键菜单状态，条带动作在此落命令 |
| TabbarStrip.vue | 条带域组件：shell/strip DOM、滚轮横移、溢出滚动阴影（scroll-timeline + IO 降级）、拖拽与自动滚动接线；自管 UI 行为，动作 emit 外抛 |
| TabbarStripItem.vue | 单签哑组件（必须单根）：props `tab/active`，emits `activate/close/contextmenu`；不碰 store/router |
| tabbar-dom.ts | DOM 契约单源：data 属性/类名/选择器/CSS 变量常量 + 属性构造与节点读取 |
| use-tabbar-edge-shadows.ts | 溢出检测 + scroll-timeline 支持探测 + IO 降级边缘阴影响应式态（`overflowed/moreStart/moreEnd/scrollTimelineSupported`） |
| tabbar-scroll.ts | L1 纯几何：`computeTabbarScrollTarget` 贴边最近化 + 双向钳制 + 1px 容差 |
| tabbar-scroll-driver.ts | L2 无框架驱动器：rAF tween 执行滚动 + settle 兜底 + 外部滚动检测 + 用户意图打断 |
| use-tabbar-auto-scroll.ts | L3 Vue 胶水：measure 注入 + 触发决策表 + rAF 帧合并调度；`activeSelector/marginVar` 缺省引 DOM 契约 |
| use-tabbar-drag.ts | SortableJS 拖拽换位（`dragging` 是滚动的暂停信号） |
| use-tabbar-context-menu.ts | 右键菜单状态与选项 |

## DOM 契约

逻辑侧（.ts 与 .vue 的 script/模板绑定）禁止散写契约字符串，一律引 `tabbar-dom.ts`；`<style>` 块属 CSS 侧不受此限。

- 属性：`data-tab-item`、`data-tab-identity`、`data-tab-affix`、`data-active`（值 `'true'`/`'false'`），由 `tabElementAttrs(tab, active)` 构造。
- 类名：`tab-close`（SortableJS filter、关闭按钮）、`tab-ghost`（SortableJS `ghostClass`、拖拽占位透明）、`tab-drag-fallback`（SortableJS `fallbackClass`、body 级克隆药丸补底色与影）。
- 选择器：`TAB_ITEM_SELECTOR` / `TAB_ACTIVE_SELECTOR` / `TAB_DRAGGABLE_SELECTOR` / `TAB_CLOSE_FILTER_SELECTOR`；CSS 变量 `TABBAR_SHADOW_MARGIN_VAR`。
- 节点读取：`isTabItemElement` / `isTabAffixElement` / `isTabGhostElement` / `tabIdentityOfElement`。

### 视图不变量

1. **TabbarStripItem 必须单根**：根元素即页签 div 本身，禁止 wrapper——SortableJS 要求可拖元素是 strip 直接子节点，`use-tabbar-drag` 的 `tabNodesOf` 读 `el.children` 过滤 `data-tab-item`。
2. **CSS 耦合不出 TabbarStrip**：`timeline-scope: --strip-scroll`（shell）、`scroll-timeline: --strip-scroll inline`（strip）、`--tabbar-shadow-size`（定义在 shell，被 auto-scroll 经 computedStyle 继承读取）依赖同组件祖先链；再拆 strip 需保持三者在同一组件。
3. **结构指纹 watch 重复是有意的**：edge-shadows 与 auto-scroll 各自 watch 一次 `tabbarStructureKey`，换取两个 composable 彼此独立，不合并共享订阅。
4. **阴影类响应式绑定**：`use-tabbar-edge-shadows` 只输出 ref，由 TabbarStrip 模板 `:class` 绑定；禁止在 composable 内命令式写 classList。
5. **DOM 所有权：拖拽 end 必须先归位再提交 store**：SortableJS 直接搬真实 DOM 而 Vue vdom 不知情；`onEnd` 先按 `onStart` 快照把 `evt.item` 归位到拖前位置（恢复「DOM=旧 vdom」的干净状态），再 `moveTab` 让 Vue 做唯一一次有序变更。若直接基于 Sortable 已改乱的 DOM 提交，Vue keyed diff（LIS 把部分节点当已就位跳过）会把 Sortable 摆好的顺序改错（尾签拖最前必现），全靠 nextTick 兜底重排救回。归位与 from/to 下标一律走 identity/快照，禁用 `evt.oldIndex/newIndex`（不含 affix，与 store 全量下标不同坐标系）；`syncStripToStore` 仅作异常兜底与未知节点清理。

## 自动滚动三层

滚动被建模为「可取消、可确认完成的命令」（对齐 VS Code 自绘滚动器与 TanStack Virtual 的 settle 语义；原生 `behavior:'smooth'` 无取消 API 无完成回调，已退役）：

- **L1 只算不算**：输入容器/激活签矩形与滚动量，输出 `{ target } | null`，不知道 DOM。
- **L2 只执行不决策**：`reveal(behavior)` 先经 `measure()` 注入件取目标；smooth = rAF tween（easeOutCubic，时长 `scale.motion.tabReveal`）；auto = 瞬时写 scrollLeft。浏览器 API（measure / requestFrame / scheduleTimer / onVisibilityChange / prefersReducedMotion / isDocumentHidden）全部构造注入——node:test 用 fake 元素 + 手动泵帧覆盖 tween/settle/打断全部路径（`tabbar-scroll-driver.test.ts`）。
- **L3 只决策不执行**：把「何时滚、用什么档」收进决策表；所有请求经 rAF 合并，同帧多次触发只测一次，混合批次 auto 优先。

### 触发决策表

| 触发源 | 行为 | 覆盖 |
|---|---|---|
| `tabbarStructureKey` 指纹变化（顺序敏感：identity+fullPath+title+entity+active，flush post） | smooth | 导航 / 增删签 / 归一签换参替换 / 标题·实体名写入 / 拖拽重排 |
| 挂载（onMounted + ResizeObserver 初次回调） | auto | 启动不动画 |
| 容器尺寸变化（ResizeObserver） | auto | 窗口缩放不抖动（每帧重启动画是 smooth 抖动的根源，故缩放走瞬时） |
| 拖拽结束（dragging ↓） | auto | 边缘自动滚动把激活签带出视野后补偿 |
| 拖拽中（dragging ↑） | cancel | 不与 SortableJS 边缘滚动抢 |
| strip 上 wheel / pointerdown / touchstart | cancel | 用户意图最高优先级，动画停在手位 |

档位降级（驱动器内）：`prefers-reduced-motion: reduce` 或 `document.hidden` → 一律瞬时。

### 驱动器不变量（改动前必读）

1. **settle 定时器必须存在**（坑 264）：遮挡页 rAF 冻结且 `visibilityState` 仍 'visible'、代码无从感知——tween 启动即挂 1s settle 定时器（遮挡页 setTimeout 照跑），核对偏差 >1px 瞬时补正；`visibilitychange` 回到可见时立即补正。凡逐帧驱动的程序化滚动都必须有这条兜底。
2. **外部滚动检测**：tween 每帧写前核对实际 scrollLeft 与上帧写入值，偏差 >2px 即中止——focus 自动滚入、拖拽边缘滚动、浏览器扩展都算外部接管，不与用户抢。
3. **重定向从当前位置续段**：运行中同目标（±1px）不重启；新目标以当前 scrollLeft 为新起点重计段。
4. **目标恒已被 L1 钳制**在 [0, maxScrollLeft]：tween 插值不会越过边界，浏览器钳制不会触发外部滚动误判。
5. 换绑元素（stripRef 变化）取消在途动画并重挂监听；destroy 释放帧、定时器与全部监听。

## GUI 自检清单

破坏性验证只碰本会话自建签。`pnpm dev` 登录后：

1. 单签无溢出：不滚动、无边缘阴影
2. 多签溢出点尾签：平滑滚出、贴边留出阴影带宽
3. 点已在视内的中间签：不动
4. 动画中滚轮横移：停在手位不回弹
5. 快速连点首尾签：无排队抖动（重定向续段）
6. 拖动窗口边缘缩放：激活签始终可见且不抖
7. 拖拽换位含边缘自动滚动后松手：激活签可见
8. 拖拽换位回归（DOM 归位模式）：尾签拖到最前、最前拖到尾、中段对调各一次，松手后顺序立即生效、无跳位闪烁，刷新后保持
8. 品牌编辑保存（归一签换参 replace）：标题变宽后位置正确
9. 关闭激活签（MRU 跳转）：新激活签滚入
10. 坑 264 回归：窗口被其他窗口完全遮挡后点尾签、>1s 后切回：位置正确
11. 首次进入：无启动动画
12. DevTools Emulation `prefers-reduced-motion: reduce` 后切签：瞬移
