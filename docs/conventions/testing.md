# 测试约定

> 新增护栏族写这里，并回写 AGENTS.md 命令速查。
> 除 `pro-table` 外，护栏一律**复用真实 dev 环境**（client:5700 + server:3300 + PostgreSQL 在线，config 不自起 webServer）。

## 测试分层

- **纯逻辑单测**：分摊公式、单号生成、search_text 生成等不连库逻辑，`pnpm test` 各包 `-r test`。
- **事务类集成测试**：库存扣减并发、负库存与允许为负的台账行为、冲正重入——必须真库（Docker PostgreSQL），`$transaction` 与行锁行为只有真库能验。
- **必须覆盖的核心服务**：库存扣减（含并发与负库存台账）、冲正重入；**改这些服务必须带测试**。
- **测试数据**：`prisma db seed` 提供基础数据（预置单位、admin 账号、示例商品/客户），测试库独立 seed，不污染开发库。
- **全流程测试（M7）**：Playwright 浏览器自动化走真实业务闭环——建商品 → 库存调整入库 → 销售出库 → 退换货 → 核对库存数字；验收清单见 `../archive/M7.md`。

## 验收证据标准（什么算"测过了"，2026-10-30）

> 起因：分类模块新增结构锁，一行 SQL 写错（`$queryRaw` 读 `pg_advisory_xact_lock` 的 void 列）让新增/改名分类 100% 失败，而 lint / typecheck / 单测 / 契约探针全绿——门禁证明不了"那条 SQL 能跑"（坑 139）。

- **先列影响面再动手**：改动点被谁调用、谁读同一份数据（含缓存键与 keep-alive 页签）、谁依赖它抛的错误码。
- **分层执行，跳层必须说明理由**：L1 静态（`pnpm lint` / `typecheck` / 契约漂移 / `check-*`）→ L2 单测（先全量再单跑目标包）→ L3 真库与真进程（SQL、事务、锁、序列化边界、错误映射，走 `probe:*` 或临时脚本，跑完清理自造数据）→ L4 e2e/GUI（真实点击，不用 evaluate 合成事件）→ L5 探针与视觉基线。
- **桩测不执行 SQL**：能证明"这条语句跑得通"的只有真库；桩测/契约单测只能证明"拿到什么结果后怎么分支"。
- **变异验证（强制）**：每新增一层守护（校验、锁、Guard、错误映射、缓存失效、管道），临时把它弄坏 → 对应用例必须变红 → 再恢复。红不了说明用例没覆盖到，重写用例，不许删守护。范例见「契约接线护栏」的验收标准。
- **边界与错误路径也要有用例**：0/1/上限/上限+1、空串、Unicode 与零宽字符、BigInt 与 Decimal 精度、并发两路互斥、依赖失败。
- **并发与时序类至少跑 3~5 轮**，单次通过不算证据。
- **报告五段**：测试矩阵（层级 × 项目 × 命令 × 结果 × 关键输出行）→ 行为变化（改前 → 改后）→ 未覆盖项（理由 + 最坏后果）→ 风险 Top3（附触发条件）→ 结论只写"可以上 / 不可以上"，不写"基本没问题"。
- **禁止**：跳过、注释、放宽断言来换绿；用"上次绿过"代替本轮实跑；只跑一次就下结论；用"应该/大概/理论上"描述结果——没跑就说没跑。

## 测试文件放哪

**api-contracts（`src/tests/`）与 server / client（与实现同目录）是两套刻意不同的规则**，不要互相"对齐"：

- **api-contracts 集中放 `src/tests/`**（2026-10-27）：该包测试的粒度是"整个契约面"而非某个函数——`schema-sweep`/`safe-parse-guard`/`enum-dup` 扫全仓 schema、`validation-messages` 横跨销售/进货/退货/库存七处同口径，实现文件旁边挂一个 `*.test.ts` 会让 20 个实现文件里混进 15 个测试。选 `src/tests/` 而非包根 `tests/` 是硬约束：`test` 脚本 glob 是 `src/**/*.test.ts`、`lint` 扫 `eslint src`、`tsconfig.include` 只含 `src` ——留在 src 内三者零改动，搬到包根则必须同步改三处，漏一处就是静默失去 lint 或类型检查。超过 20 个测试文件时再按 `tests/core/` + `tests/<域>/` 镜像分层。
- **server / client 默认与实现同目录**（`server/src/common/utils/search-text.test.ts` 挨着 `search-text.ts`）：粒度是单函数/单规则，就近比集中好找。**但也允许按域集中到同级 `__tests__/`**：当一个目录测试文件多到盖过源码（如 `server/src/modules/product/item/` 19 个测试 vs 7 个实现），可整体迁入 `__tests__/`（2026-11-07 起 item 即如此；2026-12-05 起 product/dictionaries 10 测试全迁、item 收尾最后一个 colocated `product-lock.test.ts` 也迁，两目录与 import/ 一致全量集中）——`test` glob `src/**/*.test.ts`、`lint eslint src`、`tsconfig.build` 的 `exclude **/*.test.ts` 三者都按通配，迁目录零配置改动；同目录与 `__tests__/` 都是一等公民，按目录规模选，不必全仓统一。
- **扫描型测试必须锚定扫描根**：测试搬目录会顺手搬走"相对自身定位的扫描根"（实例 `enum-dup` 取 `import.meta.url` 的目录，搬到 `src/tests/` 后扫到空集，两条规则在 0 条数据上全通过）。这类测试一律带阈值自检（`收集数 >= N` 才继续），与坑 105 的"假绿"同一条防线。

## 时区防线（机器强制 + 探针，坑 72/73/⑪）

- **ESLint**（根 config，server/src）：禁 `getHours`/`getDate` 等本地时区 getter 与 `toLocale*` 渲染——时刻→东八区字符串、日历日推算只许走 `common/utils/date.ts`，读进程时区即 lint 红。
- **哨兵测试**（`raw-sql-time-sentinel.test.ts`，随 `pnpm test`）：全 src 扫 `::timestamp` 裸 cast 与 `CURRENT_DATE`/`LOCALTIMESTAMP`——timestamptz 列 raw 比较一律 ISO 带 Z 串 + `::timestamptz`（坑 73），业务日界一律 JS 侧折算后传参（坑 ⑪）。
- **双时区单测 `pnpm test:tz`**：TZ=Asia/Shanghai 与 TZ=UTC 各跑一遍 server 单测，期望值必须逐字节一致（Windows 下 Node 响应 TZ 环境变量，已实测生效）。
- **真库日界探针 `pnpm probe:tz`**（需 dev PG 在线）：建临时表造北京零点整边界记录，断言会话时区 = Etc/UTC、ORM 写入读回瞬间无损、时刻列 ORM 窗/raw 窗与 @db.Date 列窗「当日命中 1、前日命中 0」——坑 73（写入整体 -8h）与坑 ⑪（日界退一天）类回归在这里爆掉；只造审计表并在 finally 强删，不碰业务表。
- **并发锁探针 `pnpm probe:lock`**（需 dev PG 在线，坑 74）：断言四件事——秒级 `updated_at` 令牌在快速连续写入下**失去区分力**（反例，锁死"为什么不能用时间戳"）、`version` CAS 并发**恰好一人成功**、过期令牌重放被拒（0 行）、**编辑 vs 作废并发恰好一人生效**（作废也并入同一条 version 链）；再用真实 Prisma 模型（sales_orders）验证谓词不命中抛 P2025（guardDb 的翻译入口）且事务回滚后业务表零改动。
- **时刻列语义探针 `pnpm probe:time`**（需 dev PG 在线，坑 76）：`sales_orders.updated_at` 不早于 `created_at`——坑 76 同源教训的存续不变量（防 JS 赋值回退）；原 `completed_at` 断言已随该字段退役物理删除（2026-11-30）。纯只读查询，零写入。
- **日历日契约测试**（`api-contracts/src/tests/date-string.test.ts`，随 `pnpm test`）：`dateStringSchema` 必须拒绝 `2026-02-31`/非闰年 `2026-02-29`/`2026-04-31`/`0000-00-00`/`2026-13-01`；**并锁 issue 条数**——`'abc'` 只能报「日期格式须为 YYYY-MM-DD」一条，不能再叠一条「日期不存在」（zod v4 链式 check 不短路，2026-10-27 修的是字形守卫）；`refineDateWindow` 的键名收成 `keyof S['shape']`、非法区间错误挂在 to 端、且 `dateFrom` 本身不合法时不再误挂 `dateTo`。对象级能力按 zod 真实行为锁：`.extend()` **加新键**后 refine 存活，`.omit()`/`.pick()`/`.partial()`/`.merge()` 与**覆盖已有键的 `.extend()`** 一律 throw（坑 ⑧）。server `date.test.ts` 同步锚定 `parseDate`/`beijingDayStart` 的守卫行为。
- **全量门禁 `pnpm gate:full`**：构建契约/金额包 + prisma generate（generated 不入库）→ lint → typecheck → test:tz → probe:tz → probe:lock → probe:time → probe:validation（见下节）一条链。`.github/workflows/ci.yml` 在 GitHub 跑同链（PG 以生产同款 command 起容器）；仓库现托管 Gitee、云 CI 休眠——推库前本地手动跑 `pnpm gate:full`（PG 需在线）。脚本原名 `ci`，pnpm 11 起被内置 clean-install 命令遮蔽成假绿，改名（坑 105）。

## 契约接线护栏（`pnpm probe:validation`，坑 117）

**它守的不是"schema 写对了没"，而是"schema 有没有真的被用上"。** 契约单测（`schema-sweep` / `validation-messages` / `safe-parse-guard`）只能证明 schema 会拒绝坏数据；少了 `ZodValidationPipe` 的 `@Body()` 照样编译、照样过单测，脏数据直到服务层才炸成 500 —— 这类断层只有走 HTTP 才看得见。

- **不写 fixture，专造必然非法的请求**：从契约分组对象枚举全部 `POST + 有 body` 的端点，按 `.shape` 遍历字段注入 10 种毒值，取第一个"契约拒绝且错误挂在该字段上"的组合。新增端点**自动纳入**，无需改探针。端点数量随功能增长，别在文档里写死；下限阈值在脚本内（`MIN_ENDPOINTS` / `MIN_PROBED` / `MIN_NESTED`），枚举逻辑坏掉时不允许以"零用例"形式通过。
- **六条断言**：HTTP 200（不是 400/500，铁律 2）、`code === 'VALIDATION_FAILED'`、message 是中文（词条生效）、剥掉 `字段: ` 前缀后无 zod 英文原文、`data === null`、`details` 是 `[{field,message}]` 且存在项以投毒字段为路径前缀。
- **嵌套第二轮**：带明细数组的端点（销售/退货的 create/update，当前 4 个）额外验证明细错误路径保留了下标（`items.0.qty`）——被拍平成 `qty` 时校验仍会拒，但前端格子标红会落到整行，是独立故障。
- **白名单**：`{}` 就合法的端点在探针里登记原因（当前 2 条：`inventoryContracts.stockWarningCount`、`categoryContracts.categoryTree`——库存预警计数、分类树均无入参，body 声明为 `z.object({})`）；探针会反向自检"白名单声称允许空 body 的 schema 真的接受 `{}`"，过期条目直接红；条数有上限（10）逼人解释。
- **阈值防退化**：枚举数、实际探测数、嵌套数各有下限（常量在脚本内），低于下限一律失败——枚举逻辑坏掉时不允许以"零用例"形式通过；端点数变动时按实跑结果同步核对，别把数字抄进文档。
- **验收标准（一句话）**：把任意一个 controller 的 `ZodValidationPipe` 删掉，`pnpm gate:full` 必须红。实测把 `dictionaries.controller.ts` 的 `@Body(new ZodValidationPipe(BrandSaveSchema))` 改成 `@Body()`，探针报 `brandContracts.brandCreate … HTTP 500`。
- **实现注意**：探针要在进程内启动 Nest 取真 DI，而 `tsx`/esbuild **不写 `emitDecoratorMetadata`** → 必须 `nest build` 后 import `dist/`（脚本内 `probe:validation = nest build && node --import tsx …`）；其它直连 DB 的探针无此约束。


## 护栏族（`pnpm e2e*`）

- **前置**：新机器先 `pnpm exec playwright install chromium --only-shell`（护栏全走 headless，装 shell 足矣；headed 调试 / `--ui` / `codegen` 才需完整 chromium）。
- **API 级护栏走契约帮手（2026-10-26）**：write-paths / brand-rules / sale-search / return-flow 四族的接口调用统一经 `e2e/helpers/api.ts`——path 取契约端点常量、body 按 `InferBody`（z.input）推导，**契约字段改名在 `pnpm typecheck` 直接红**（e2e 已并入根 typecheck 链，`e2e/tsconfig.json`，strict 关闭只做契约漂移检测），根治坑 102 的手拼 body 假失败；本地跑前确保契约包 dist 新鲜（`pnpm dev` 的 tsup watch 自动保证）。新增 API 级用例禁止再散写 URL 字符串、禁止绕过类型直传 `unknown` body。
- **商品分类域 `pnpm e2e:category-rules`（41 用例）**：族内两个 spec 共用 `support.ts`（前缀 `e2e-cat-<ts>`、自建自清、破坏性操作只碰自建临时数据）。`category-rules.spec.ts` = A 面板骨架 / B 新建 / C 编辑（含详情抽屉里的联表分类名刷新，列表表格没有分类列）/ D 删除（D6 锁「确认层提前给出子分类数」）/ E 排序（拖拽落库顺序 + 刷新后保持 + `version` 不动，E5 锁「拖序后旧 version 仍能改名」——位置不进行级令牌的护栏，E6 锁 footer 上移/下移这条不依赖拖拽的通路（选中分类后按钮出现，首位「上移」禁用））；`category-linkage.spec.ts` = F 列表联动（子树筛选 total 对接口、未分类哨兵、坑 137 不回退、筛选×关键字）/ G 商品侧（批量移至分类、导入 5 级路径与 6 级行级报错）/ H 业务错误中文文案。**三个 naive/虚拟滚动坑**：① 树与级联都是虚拟列表，后建的分类在底部「不在 DOM 里」——`locator.dragTo` 会为源与目标反复滚动直到超时，改用 `dragRow()`（真实鼠标 down/move/up + 先 `scrollIntoViewIfNeeded`）；② 级联选项要 `page.mouse.wheel` 边滚边找（类名是 `.n-cascader-option`，选择器本体是 div 不是 input）；③ 树的 `pattern` 过滤对 `fill()` 不刷新，得 `pressSequentially`，且滞后一个输入事件；④ 弹窗里的「上级分类」是树形下拉（NTreeSelect，层级缩进 + 顶层「无（作为一级大类）」，可搜索）：`pickParentOption()` 走「输入过滤 → 点名字精确匹配的节点文本」，不再手工滚虚拟列表；过滤会重建节点，点击可能撞上 detached，所以它以"选中结果出现"为判据重试，而不是假设一次点击必生效。自清理收在 `deleteCategoriesDeepestFirst()`：一次取树算深度、深的先删、每条断言 `OK`（**清理失败必须红**——此前 afterAll 只 `apiRetry` 不看 code，顺序错了就每轮往库里堆一棵树而 suite 全绿，坑 140）。**验收口径是「跑完库里回到基线行数」，不是「全绿」**。计数断言一律「footer = 接口分类数」（虚拟哨兵不计入）。
- **组件回归 `pnpm e2e pro-table`（58 用例）**：经演示页 `/dev/pro-table` 自包含（同款 mock 数据免后端、占位 auth + mock `/auth/me` 免登录、独立 vite 5720 + strictPort）。**该路由仅 `import.meta.env.DEV` 注册**（生产包不产 chunk），dev server 下 `DEV=true` 仍可达，护栏不受影响。entry 组 29 覆盖 decimal 净化吞键 / 候选竞态与 pickJumpTo / 锁定与重搜回填 / 跳格链与行增删 / 键盘回退与在途守卫 / Ctrl+D 抄行 / 面板勾选重置 / 拖拽排序与列宽持久化 / 候选层定位几何与表头避让 / 激活行与空态 / 校验失败标记 / 固定行 / IME 组合存活；display 组 29 覆盖排序三态 / 跨页选择 / remote 排序分页外抛 / 固定列与手柄归属 / 调宽上限与不变式 / 幽灵滚动裁剪 / 面板固定侧切换 / 空态与加载遮罩 / 行双击落点。逐条用例名见 `e2e/pro-table.spec.ts`。
- **视觉 `pnpm e2e:visual`（15 关键路由）**：登录/首页/POS/dev 演示页 + 销售（列表/详情/明细底窗/退货列表/退货详情）+ 商品（列表/导入弹层）+ 库存（实时/流水）+ 进货列表 + 客户列表（`e2e/visual/`，独立 config）。**验收语义：等价重构 = 不更新基线全绿；有意视觉变更才 `--update-snapshots` 且 commit message 给理由**。
- **视觉数据自给自足（2026-10-19 起）**：`fixtures` 项目（`fixtures.setup.ts` → `visual-fixtures.ts`）按固定编码/名称/业务日期**幂等**建固件（走应用 API，守库存唯一入口铁律）；spec 侧 `page.clock.setFixedTime` 把浏览器「今天」钉在 2026-01-15 → 基线不再依赖「开发库里恰好有数据」，也不再逐天漂移。
- **两条明确不立基线**：`/system/log`（每轮新增服务端打点行、按时间倒序 → 顶部行恒变）；`/system/user`（「最近登录」逐轮变 → ProTable 按内容量宽 → 其后弹性列整体位移 3px，遮罩也救不了，见坑 70）。
- **残余暴露（「库里多出来东西」方向）**：带日期窗的页面由冻结时钟隔离（真实时间的单据/流水落在窗外，不进基线）；但无日期窗的三页——`/inventory/records`、`/customer`、`/product/list`——列的是全量行，开发库**新增**记录会顶翻基线。`/inventory/records` 已改为「URL 深链带筛选词直达（`Records.vue` 读 `route.query.keyword` 初始化，量宽随之吃筛选后数据——**fill 补筛选没用，首启量宽已按全量首页量过**，坑 70 同族：库里新增更宽的备注/商品名流水会把列撑宽 1px、筛选后的行也整体位移）」；`/customer`、`/product/list` 仍按需重采（锚点行恒定后重采即稳定，如 e2e write-paths 锚点）。
- **检索语义 `pnpm e2e:sale-search`（7 用例）**：锁销售列表全文检索端到端契约——明细行唯一词（行级 searchText）、单号小写命中（**大小写不敏感回归位**：splitKeywords 归一 vs 单头原大小写曾静默漏配）、跨维交叉（单号词 × 商品词同单 AND）、零命中、隐藏作废联动、锚点自建与清理。
- **退货流程 `pnpm e2e:return-flow`（8 用例）**：锁灵活退货模型——锚点自建、无关联退货回增、超退不阻断（服务端直接放行、前端仅提示）、编辑冲正重出（库存逐步断言 + 乐观锁过期拒）、自定义行只退钱零库存流水、退货全文检索、作废收口库存复原。
- **写路径 `pnpm e2e:write-paths`（写路径族，2026-10-24 / 2026-10-27 扩 / 2026-11-04 繁忙重试）**：锁主数据与单据写路径主干——客户/商品 create+update 存档、商品编码唯一拒（confirmed=true 直锚 DB 唯一，绕开名称相似怀疑弹窗）、品牌/单位忽略大小写重名拒、编辑契约已 omit initialQty（期初库存仅新建有效）、进货 create 入库 → cancel 冲正。锚点固定身份复用（商品 WP-E2E / 客户 / 单位 / 品牌固定名），收尾恒等式：库存 0；单据日期用真实今天（落在视觉冻结窗外，不进单据类基线）。同族 `write-paths-validation-ui.spec.ts`（2026-10-27）补**前端先拒**通路：绕过输入框 maxlength 直接调真实 api 函数，断言 `RequestError` 三件套与 VALIDATION_FAILED 同形、toast 是契约原文、**不是**"页面出现异常"、且只弹 1 条（`handled` 让全局兜底跳过）；反向验证：parseBody 退回裸 `parse()` 即红。同族 `write-paths-unavailable-retry.spec.ts`（`SYSTEM_UNAVAILABLE` 自动重发一次：只建一条、无**错误** toast——「保存成功」那条必须还在，否则说明失败被吞）。**自建自清一律按名字查回来逐条删**，不要只删最后赋值的 id：断言在中途失败时那个 id 还没赋值，每失败一次就往库里漏一条（本轮实测漏 2 条，验收仍是「跑完库里回到基线行数」）。
- **品牌域 `pnpm e2e:brand-rules`（9 用例，2026-10-24）**：品牌管理不变式——锚点准备幂等（品牌复用 + 残留清场）；改名与引用商品 searchText 同事务重算（档案检索新旧名切换；锚点名与改名目标刻意无前缀包含关系——检索是 contains）；行级快照冻结（历史单据行品牌名与行级检索不随改名回填）；停用引用语义（新引用拒 DICTIONARY_BRAND_DISABLED / 停用档占名拒 BRAND_EXISTS / 编辑同 brandId 沿用放行）；删除双防线（无引用可删 + 引用预检 IN_USE 中性文案；断言用自身锚点，族间零耦合）；差量语义（不传=不改 + 显式 null=清空）；导入路径品牌解析（缺失即拒 / 按名命中 / 改名后新名命中 / 停用拒）；拼音搜索（全拼/首字母命中 + options 零参全量）；收尾恒等式。商品导入的品牌解析与库内查重同口径（normalizeForDup）。
- **POS 开票列 `pnpm e2e:pos-tax`（2 用例）**。
- **单位域 `pnpm e2e:unit-rules`（11 用例 = u0 准备 + u1~u8 + u9 清理，2026-11-05；2026-11-26 随 Unit.vue 拆独立页同步）**：Unit.vue 独立页与品牌域同构，锁「页面 + 单位端点」链上的易回归语义——打开编辑不改直接确认**不发更新请求、版本不涨**（差量判定在发请求前）；行内启停**只翻状态**、名称不动、版本 +1；版本冲突两条真出路（「保留我的修改」换新令牌**重发同一份差量** → 我的改动落库、对方非本次所改字段不被覆盖；「重新加载最新」按 `unit/detail` 实取 → 输入框回到服务端值且不写库）；批量停用全是目标状态如实说「无需变更」；停用引用语义（新商品挂停用单位拒 DICTIONARY_UNIT_DISABLED / 编辑同 unitId 沿用放行）；删除双防线（被引用 IN_USE 拒 → 删商品后可删）；导入路径单位解析（缺失/停用行级拒）。锚点 `zp?` 前缀自建自清；列表 id DESC → 新行在第 1 页顶，用例先用关键字收窄再点（placeholder「单位名称」）；默认勾着「隐藏停用单位」，验证停用后仍要选中时先取消勾选。
- **分类域 `pnpm e2e:category-rules`（新增 C5/C5b/C6/C7，2026-11-06）**：分类是 NTree + 弹窗（不是 ProTable），锁四条前端语义——C5 版本冲突弹窗「保留我的修改」→ 用 `details.currentVersion` 换新令牌重发同一份差量，落库且版本前进两次；C5b「重新加载最新数据」→ 弹窗回填服务端最新内容、我的改动不落库；C6 打开即确认 → 客户端短路「没有需要保存的改动」、不发写请求、版本不涨；C7 只改名 → `parentId` 原样保留（差量不把别人改过的位置写回旧值）。
- admin 密码按 AGENTS.md 约定只读使用。

## 视觉护栏的确定化（三类像素竞态，已在护栏侧或源码侧根治）

- **动画与光标**：addInitScript 冻结；收尾 networkidle + `document.fonts.ready`；当前无 canvas 图表（echarts 已随报表移除），如需 canvas 图表要等动画时长再截。
- **像素重绘（坑 69）**：launchOptions 加 `--disable-partial-raster`（与 `--disable-lcd-text` / `--force-color-profile` / `--disable-gpu` 同块）——Chromium 局部光栅按失效区域重绘，圆角弧边/线交的覆盖率取整差 1/255（肉眼不可见但逐字节恒不等，实测 37-44px/页）；`--num-raster-threads=1` 无效。
- **字体量宽（坑 68）**：display 表首启列宽基线在数据到手时用 canvas 量宽，回退字体量出的宽（差 8px、数字宽差 ~7%）会被固化成基线且 settle 救不了——源码侧 whenFontReady 已根治；`fonts.ready` 只等采样时刻已挂起的加载，须先显式 `load()` 全部声明面再等 ready。
- **日期窗**：`page.clock.setFixedTime(2026-01-15)` 钉死前端「今天」——日期窗/快捷项默认值逐轮恒等，且冻结窗取**过去月**，真实时间的业务数据不会漏进基线。服务端戳（`created_at`）不受影响；按服务端实时戳过滤的项在冻结时钟下表现为固定值，基线只锁结构/对齐。
- **重试**：`retries: 1` 只兜真实环境瞬时请求抖动——像素 diff 是确定性失败，重试不会掩盖真差异。
- **基线陈旧先证伪再重采**：像素差异若涉列宽/文本截断，先 `git stash` 抹掉全部源码改动复跑——同样失败即证明不是本轮改动引入（多为旧基线捕获于回退字体帧，见坑 68），再 `--update-snapshots` 重采并在 commit message 写清判据。仓库老基线里 `inventory-records-win32.png` 就是这种：旧图商品名称/客户列截断成「视觉...」，实际渲染已是 Inter 真字宽。
- **基线重采前置**：先连跑 ≥2 轮逐字节比对全部 actual 确认恒等，再 `--update-snapshots`，采完立即复跑确认全绿。
- **API 验收探针的数据卫生**：自建临时单据要挪出默认可见窗口再跑视觉（如 sale_date 改往月）——作废留档的单仍会出现在列表基线里。

## 页面自动化编写要点

- addInitScript 每次导航（含用例内 reload）都会重跑，**勿在其中清理持久化键**——会自毁用例中途落盘的数据；每 test 本就全新 context，无需清理。
- 视觉固件是**持久**数据集（基线拍的就是它），与行为族「锚点自建自清」相反：只确保存在、不清理；隔离靠统一前缀「视觉基线」+ 固定业务日期。开发库被重置后：重跑固件 → 重采一次基线（单号与 `created_at` 属固有变化，不试图抹平）。
- SortableJS forceFallback 拖拽需分步 move 且每步留 ~40ms 间隔（零间隔瞬时序列不启动），负载下偶发不提交要带重试。
- 锚点自建自清的护栏：Playwright 的 page 是 per-test fixture、进不了 beforeAll——建单/清场各占一个用例位（serial 保序）；token 每轮 `Date.now()` 唯一，防上轮崩溃残留串数。
- 写「带 token 的页内 API 调用」前先导航到应用域（about:blank 下 localStorage 拒绝访问）。
- 乐观锁版本是秒级精度：spec 里要隔 ≥1.5s 才制造得出可分辨的过期版本（同秒提交测不出过期）。
- IME 组合态用真实 compositionstart/compositionend 序列守卫——`fill()` 不走组合态，对这类 bug 全盲。
