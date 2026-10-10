# 测试约定

> 原 AGENTS 9.6 迁入（2026-09-22 分层拆分）。


- **测试分层**：纯逻辑（分摊公式、单号生成、search_text 生成）= 不连库的单测；事务类（库存扣减并发、负库存拦截、冲正重入）= Docker 起 PostgreSQL 测试库的真实集成测试（`$transaction` 与行锁行为必须真库验证）
- **单元测试**：必须覆盖核心服务——库存扣减（含并发与负库存拦截）、冲正重入；改这些服务必须带测试（2026-10-04：均价/FIFO 测试随成本体系/资金域退役）
- **测试数据**：`prisma seed` 提供基础数据（预置单位、角色、示例商品/客户），测试库独立 seed，不污染开发库
- **全流程测试（M7）**：**Playwright** 浏览器自动化走真实业务闭环：建商品 → 库存调整入库 → 销售出库 → 退换货 → 盘点 → 核对报表数字（2026-10-04：采购入库/收付款步骤随域退役）
- **视觉回归护栏（2026-10-07 样式架构重立）**：`e2e/visual/visual.spec.ts`（`pnpm e2e:visual`，独立 config 于 e2e/visual/）——10 关键路由（登录/首页/POS/销售列表与详情/商品列表与导入弹层/库存/报表/dev 演示页）登录后像素比对基线，**复用真实 dev 环境**（client:5700 + server:3300 + PostgreSQL；config 不自起 webServer，跑前确认三者在线）。编写要点：addInitScript 冻结动画与光标（像素级非确定性来源）；networkidle + document.fonts.ready 收尾；retries: 1 只兜真实环境瞬时请求抖动（像素 diff 是确定性失败，重试不会掩盖真差异）；echarts 是 JS 驱动 canvas 冻结不到，Dashboard 等足动画时长再截。**验收语义：等价重构 = 不更新基线全绿；有意视觉变更才 `--update-snapshots` 且 commit message 给理由**；跨天日期位漂移属预期更新。admin 密码按 AGENTS 约定只读使用。**API 验收探针的数据卫生**：自建临时单据要挪出默认可见窗口再跑视觉（如 sale_date 改往月）——作废留档的单仍会出现在列表基线里（2026-10-07 打印状态验收即中：作废临时单污染列表+详情两页基线）
- **检索语义护栏（2026-10-08）**：`e2e/sale-search/sale-search.spec.ts`（`pnpm e2e:sale-search`，独立 config）——8 用例锁定销售列表全文检索端到端契约：明细行唯一词（行级 searchText）/单号小写命中（**大小写不敏感回归位**：splitKeywords 归一 vs 单头原大小写曾静默漏配）/跨维交叉（单号词×商品词同单 AND）/零命中/隐藏作废联动/锚点自建与清理。**复用真实 dev 环境**（同视觉护栏前置：5700/3300/PG 在线）；**锚点单自建自清**：beforeAll 建两张自定义行锚点单（不动库存）、token 每轮 `Date.now()` 唯一（防上轮崩溃残留串数）、末用例作废收尾；Playwright 的 page 是 per-test fixture 进不了 beforeAll——建单/清场各占一个用例位（serial 保序）；页内带 token 调 API 先导航到应用域（about:blank 下 localStorage 拒绝访问）
- **组件回归护栏（2026-09-21；2026-10-04 起 ProTable 唯一护栏）**：`e2e/pro-table.spec.ts` 经演示页 `/dev/pro-table` 自包含（同款 mock 数据免后端、占位 auth 免登录、独立 vite 5720+strictPort）——`pnpm e2e pro-table` 58 用例：entry 组 29（自 entry-table 护栏平移：decimal 净化吞键归一/suggest 竞态选中/pickJumpTo、锁定双形态与重搜回填/跳格链与行增删/键盘回退与修饰键及搜索在途守卫/Ctrl+D 抄行族/面板勾选守卫重置/拖拽排序与列宽持久化（双击自适应 + Shift 双击重置两态）/候选层定位几何与表头避让/激活行指示与空态/校验失败标记/零值警示/固定行形态/IME 组合存活——2026-10-05 新增，fill() 不走组合态对这类 bug 全盲，用真实 compositionstart/end 序列守卫）+ display 组 29（排序三态/选择与跨页保持/remote 排序分页外抛/固定列 sticky 阴影/手柄归属（AG Grid 原生语义）与层叠阶梯/右固定列左缘手柄反向拖拽/固定列调宽上限 cap/同侧多列固定偏移实时跟随/总宽不变式与拖宽不动他列（填充列）/拖宽跨界阴影同帧/拖弹性列全程满宽/缝 split 零重叠/幽灵滚动区间裁剪/面板固定侧切换/空态/加载遮罩/行双击落点列）。`e2e/entry-table.spec.ts` 已随 EntryTable 退役删除（2026-10-04 大统一，其 27 用例早已平移在 pro-table entry 组）。两个编写坑：addInitScript 每次导航（含用例内 reload）都会重跑，勿在其中清理持久化键（会自毁用例中途落盘的数据——每 test 本就全新 context 无需清理）；SortableJS forceFallback 拖拽需分步 move 且每步留 ~40ms 间隔（零间隔瞬时序列不启动），负载下偶发不提交要带重试。（full-flow.spec.ts 已于 2026-09-22 删除——旧框架遗留、不可运行）

