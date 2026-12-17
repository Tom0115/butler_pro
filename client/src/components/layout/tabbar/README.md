# 页签栏（AppTabBar）

> 页签栏视图壳 + 自动滚动子系统。状态机、命令层、守卫与 KeepAlive 机制的 canonical 在 `stores/tabbar/README.md` 与 `docs/conventions/frontend.md`「页签栏与 KeepAlive」段；本文件只收滚动子系统的架构与验收。

## 目录

| 文件 | 职责 |
|---|---|
| AppTabBar.vue | 视图壳：页签条、滚轮横移、溢出滚动阴影（scroll-timeline + IO 降级）、右键菜单、刷新按钮；不持有滚动逻辑 |
| tabbar-scroll.ts | L1 纯几何：`computeTabbarScrollTarget` 贴边最近化 + 双向钳制 + 1px 容差 |
| tabbar-scroll-driver.ts | L2 无框架驱动器：rAF tween 执行滚动 + settle 兜底 + 外部滚动检测 + 用户意图打断 |
| use-tabbar-auto-scroll.ts | L3 Vue 胶水：measure 注入 + 触发决策表 + rAF 帧合并调度 |
| use-tabbar-drag.ts | SortableJS 拖拽换位（`dragging` 是滚动的暂停信号） |
| use-tabbar-context-menu.ts | 右键菜单状态与选项 |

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
8. 品牌编辑保存（归一签换参 replace）：标题变宽后位置正确
9. 关闭激活签（MRU 跳转）：新激活签滚入
10. 坑 264 回归：窗口被其他窗口完全遮挡后点尾签、>1s 后切回：位置正确
11. 首次进入：无启动动画
12. DevTools Emulation `prefers-reduced-motion: reduce` 后切签：瞬移
