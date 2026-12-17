# tabbar 状态机（stores/tabbar）

> 页签状态机核心，headless 架构：全部状态与决策在此，视图壳（`components/layout/tabbar/AppTabBar.vue`）只读状态、只经命令层触达破坏性操作。行为契约的 canonical 全局段在 `docs/conventions/frontend.md`「页签栏与 KeepAlive」；本文件是分层、变更契约与不变式的组件级 canonical。全部模块可 node:test（`pnpm --filter @butler/client test`）。

## 分层

```
model.ts        领域词汇：TabRecord / TabRouteInput / 身份与标题纯函数 / 形状校验（对外导出面，tab-guard.ts 直连）
actions.ts      纯 reducer：TabSnapshot × 输入 → TabMutation（open/close/move/setEntity/restore）
plan.ts         纯计划：close/refresh 计划产出 + 结构化事实复核（closePlanStatus / refreshPlanStatus）+ 换参替换判定（tabReplacementTargetOf，router.beforeEach 消费）
refresh.ts      刷新两阶段状态机单点：ticks+phases 状态转移纯函数 + cachedTabNames 派生
reconcile.ts    水合校正：按当前路由表重算字段、弃死签、去重、钉住稳定前置
persistence.ts  版本信封存储（v1）：逐条严格形状校验、静默降级
commands.ts     编排层：单飞互斥 → plan → confirmDiscard → 事实复核 → store 执行 → 释放守卫 → 导航（失败回插补偿）
internal.ts     能力端口：readContext / close / beginRefresh(RefreshClaim) / restoreTabs，Symbol 挂载
index.ts        Pinia 薄壳：响应式状态 + commit + cachedNames computed + 公共 API
```

依赖方向单向向下：commands → internal/plan → actions/model/refresh；index 粘合全部；commands 不依赖 Pinia/vue-router（依赖注入 navigate/confirmDiscard/releaseGuards/onError）。composables/tabbar 是守卫与绑定的外圈：tab-guard 注册表（组件级注册 + scope dispose，key 同为页签身份）、discard-dialog-gate 单活跃确认闸（新确认或新导航开始以取消语义收口挂起弹窗）、tab-unload-guard 全局 beforeunload——router.ts 经 plan.ts 的 tabReplacementTargetOf 接入换参判定，关闭族命令在导航成功后才释放守卫（导航失败回插时守卫保留）。

## 身份单键空间

页签身份 `identity = normalizeTabKey(tabKey) ?? fullPath`（单源 `tabIdentityOf`）。MRU 访问序（visitOrder）、刷新 ticks、刷新 phases、守卫表（composables/tabbar/tab-guard.ts）全部按 identity 寻址；fullPath 只是 TabRecord 上的导航数据。归一签（tabKey）换参时原位替换 fullPath，身份不变，一切按键状态自动跟随；同路径旧签补齐 tabKey 时旧身份（fullPath）从访问序退役（touchVisit 第三参）。

## 变更契约

- **TabMutation**：`{ tabs, visitOrder, activeIdentity, activeFullPath, jumpTo, changed, closed }`——reducer 唯一出口；`changed:false` 时保持原引用，store 的 commit 只在有变更时写回。激活（identity+fullPath）也在 mutation 内，无 commit 外写入。
- **计划**：`planXxx(context, …)` 产出可辨识联合（ready / missing / unclosable / empty）。ready 计划携带确认目标与跳转策略；**有效性 = 结构化事实复核**：close 看确认集合逐个仍存在且可关，refresh 看目标存在且 fullPath 未变——实体标题写入、拖拽、重访压序不使计划失效（无全局修订号）。
- **命令结果**：`{ ok: true, closed } | { ok: false, reason, closed }`，reason ∈ cancelled/busy/missing/unclosable/empty/stale/navigation-failed/refresh-failed。navigation-failed 前 store 已回插 closed 记录（restoreTabs），页签表与路由重新收敛。
- **RefreshClaim**：`internal.beginRefresh(identity)` 返回 `{ identity, commit(plan), cancel() }`；commit 内单点完成事实复核 → phase=reloading+tick 推进 → nextTick → 回落 → 释放；cancel 与 commit 终态互斥，占位必然释放。

## 不变式（改代码前先读）

1. 钉住签连续占据 tabs 前缀（pinnedFirst 在每次可能乱序的 mutation 后维持；moveTab/插入以 `pinnedPrefixLength` 为锚）。
2. refresh phases 有条目 ⟺ 该页签刷新会话进行中（claim 终态保证删条目；tick 留存不随会话删除）。
3. `cachedNames` 是 `cachedTabNames(tabs, refreshState)` 的 computed 纯派生，禁手动 sync、禁在别处复算。
4. 公共 store 不暴露 close/closeOthers/closeAll/refresh/beginRefresh/restoreTabs——破坏性能力只经 `createTabbarCommands`（测试固化此断言）。
5. 批量关闭只提交精确确认集合，执行层再过滤 isClosable（防确认窗口内钉住翻转，双层防御）。
6. MRU 关闭回退：优先访问序最近幸存签，空序退化位置邻接（右→左），访问序死引用容忍、关闭时剪枝。

## 测试

`node --import tsx --test src/stores/tabbar/*.test.ts`：actions/plan/refresh/reconcile/persistence 纯函数表驱动；commands.test 用 fake store 事件序列断言编排契约；commands.integration.test 用真 Pinia store 验与命令层协作；tabbar.test 固化 store 公共行为与不变式。测试直连相对路径，禁 `@/` alias（node:test 下不解析）。
