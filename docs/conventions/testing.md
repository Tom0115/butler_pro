# 测试约定

> 新增护栏族写这里，并回写 AGENTS.md 命令速查。
> 除 `pro-table` 外，护栏一律**复用真实 dev 环境**（client:5700 + server:3300 + PostgreSQL 在线，config 不自起 webServer）。

## 测试分层

- **纯逻辑单测**：分摊公式、单号生成、search_text 生成等不连库逻辑，`pnpm test` 各包 `-r test`。
- **事务类集成测试**：库存扣减并发、负库存与允许为负的台账行为、冲正重入——必须真库（Docker PostgreSQL），`$transaction` 与行锁行为只有真库能验。
- **必须覆盖的核心服务**：库存扣减（含并发与负库存台账）、冲正重入；**改这些服务必须带测试**。
- **测试数据**：`prisma db seed` 提供基础数据（预置单位、角色、示例商品/客户），测试库独立 seed，不污染开发库。
- **全流程测试（M7）**：Playwright 浏览器自动化走真实业务闭环——建商品 → 库存调整入库 → 销售出库 → 退换货 → 盘点 → 核对报表数字；验收清单见 `../acceptance/M7.md`。

## 护栏族（`pnpm e2e*`）

- **前置**：新机器先 `pnpm exec playwright install chromium --only-shell`（护栏全走 headless，装 shell 足矣；headed 调试 / `--ui` / `codegen` 才需完整 chromium）。
- **组件回归 `pnpm e2e pro-table`（58 用例）**：经演示页 `/dev/pro-table` 自包含（同款 mock 数据免后端、占位 auth 免登录、独立 vite 5720 + strictPort）。entry 组 29 覆盖 decimal 净化吞键 / 候选竞态与 pickJumpTo / 锁定与重搜回填 / 跳格链与行增删 / 键盘回退与在途守卫 / Ctrl+D 抄行 / 面板勾选重置 / 拖拽排序与列宽持久化 / 候选层定位几何与表头避让 / 激活行与空态 / 校验失败标记 / 固定行 / IME 组合存活；display 组 29 覆盖排序三态 / 跨页选择 / remote 排序分页外抛 / 固定列与手柄归属 / 调宽上限与不变式 / 幽灵滚动裁剪 / 面板固定侧切换 / 空态与加载遮罩 / 行双击落点。逐条用例名见 `e2e/pro-table.spec.ts`。
- **视觉 `pnpm e2e:visual`（11 关键路由）**：登录/首页/POS/销售列表/销售详情/销售明细底窗/商品列表/商品导入弹层/库存/报表/dev 演示页（`e2e/visual/`，独立 config）。**验收语义：等价重构 = 不更新基线全绿；有意视觉变更才 `--update-snapshots` 且 commit message 给理由**；跨天日期位漂移属预期更新。
- **检索语义 `pnpm e2e:sale-search`（7 用例）**：锁销售列表全文检索端到端契约——明细行唯一词（行级 searchText）、单号小写命中（**大小写不敏感回归位**：splitKeywords 归一 vs 单头原大小写曾静默漏配）、跨维交叉（单号词 × 商品词同单 AND）、零命中、隐藏作废联动、锚点自建与清理。
- **退货流程 `pnpm e2e:return-flow`（8 用例）**：锁灵活退货模型——锚点自建、无关联退货回增、超退两段式（首提拒 + 确认放行）、编辑冲正重出（库存逐步断言 + 乐观锁过期拒 + printed 复位）、自定义行只退钱零库存流水、退货全文检索、作废收口库存复原。
- **POS 开票列 `pnpm e2e:pos-tax`（2 用例）**。
- admin 密码按 AGENTS.md 约定只读使用。

## 视觉护栏的确定化（三类像素竞态，已在护栏侧或源码侧根治）

- **动画与光标**：addInitScript 冻结；收尾 networkidle + `document.fonts.ready`；echarts 是 JS 驱动 canvas 冻结不到，Dashboard 等足动画时长再截。
- **像素重绘（坑 69）**：launchOptions 加 `--disable-partial-raster`（与 `--disable-lcd-text` / `--force-color-profile` / `--disable-gpu` 同块）——Chromium 局部光栅按失效区域重绘，圆角弧边/线交的覆盖率取整差 1/255（肉眼不可见但逐字节恒不等，实测 37-44px/页）；`--num-raster-threads=1` 无效。
- **字体量宽（坑 68）**：display 表首启列宽基线在数据到手时用 canvas 量宽，回退字体量出的宽（差 8px、数字宽差 ~7%）会被固化成基线且 settle 救不了——源码侧 whenFontReady 已根治；`fonts.ready` 只等采样时刻已挂起的加载，须先显式 `load()` 全部声明面再等 ready。
- **重试**：`retries: 1` 只兜真实环境瞬时请求抖动——像素 diff 是确定性失败，重试不会掩盖真差异。
- **基线重采前置**：先连跑 ≥2 轮逐字节比对全部 actual 确认恒等，再 `--update-snapshots`，采完立即复跑确认全绿。
- **API 验收探针的数据卫生**：自建临时单据要挪出默认可见窗口再跑视觉（如 sale_date 改往月）——作废留档的单仍会出现在列表基线里。

## 页面自动化编写要点

- addInitScript 每次导航（含用例内 reload）都会重跑，**勿在其中清理持久化键**——会自毁用例中途落盘的数据；每 test 本就全新 context，无需清理。
- SortableJS forceFallback 拖拽需分步 move 且每步留 ~40ms 间隔（零间隔瞬时序列不启动），负载下偶发不提交要带重试。
- 锚点自建自清的护栏：Playwright 的 page 是 per-test fixture、进不了 beforeAll——建单/清场各占一个用例位（serial 保序）；token 每轮 `Date.now()` 唯一，防上轮崩溃残留串数。
- 写「带 token 的页内 API 调用」前先导航到应用域（about:blank 下 localStorage 拒绝访问）。
- 乐观锁版本是秒级精度：spec 里要隔 ≥1.5s 才制造得出可分辨的过期版本（同秒提交测不出过期）。
- IME 组合态用真实 compositionstart/compositionend 序列守卫——`fill()` 不走组合态，对这类 bug 全盲。
