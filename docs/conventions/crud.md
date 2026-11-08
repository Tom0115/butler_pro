# 增删改查固定流程（CRUD）

> 铁律速查与各 conventions 是分域细则；本文是**写命令的执行序**——新增或改造任何写端点，先按第 1 节走完九段，再过第 12 节五条红线，最后用第 10 节自检。
> 顺序即正确性：任何一段提前、挪到事务外或与另一段合并，都会退化成右列那类事故。

## 1. 写命令九段（固定顺序，不许跳）

| # | 段 | 必须做的事 | 落点 | 漏了会怎样 |
|---|---|---|---|---|
| 1 | 契约 | 端点 + body/response schema + 错误码进契约包；可空字段三态（undefined 不改 / null 清空）；数组必须有 `.max()`；id/version 用 `idField`/`versionField` | `packages/api-contracts` | 前后端漂移；脏数据到服务层才炸 500 |
| 2 | 路由 | 全 `POST /api/<模块>/<动作>`；`@Body()` 配 `ZodValidationPipe`；操作者用 `@CurrentUser()`，IP 取 `req.ip` | controller | 绕过校验；审计缺人缺 IP |
| 3 | 守卫 | 鉴权 → `@Idempotent()` 原子占位 → 预算检查（`remainingMs <= 0` 不启动业务） | `common/idempotency` | 超时重试双写；键被钉死 24h |
| 4 | 预读 | 事务外只做快路径：取 before 快照，version 过期**优先于**引用判定；引用预检 `findFirst` 命中即停；before 只喂审计与快路径，**算增量一律锁内重读**（§12） | service | 审计无 before；用户先去改一堆商品 |
| 5 | 事务 | 一律走 `withWriteTx(prisma, guardMap, fn)`——内部就是 `$transaction(fn, businessTxOptions())` + 首行 `applyStatementBudget(tx)` + `guardDb` 包**整段**；分类把 `lock_timeout` 计入 `txOptions` | `common/crud/write-tx.ts` | 5s 假超时；事务级错误落 500 |
| 6 | 写 | CAS 单语句：`updateManyAndReturn({ where: { id, version }, data: { ..., version: { increment: 1 } } })`；空数组回查区分 NOT_FOUND / VERSION_CONFLICT；唯一性交 DB 索引 | `common/prisma/guard-db.ts` | 丢更新；check-then-act 并发双插 |
| 7 | 副作用 | 库存只走 `changeStock`/`initStock`/`changeStockBatch`；价格史、流水、计数器与主写同事务；批量语句数与行数无关 | `inventory.service.ts` | 账实不符；5000 行撞事务超时 |
| 8 | 审计 | `opLog.log(entry, { tx })` **同事务且不吞错**；before/after 同源；批量 detail 固定四数 | `operation-log.service.ts` | 删了改了查不到是谁干的 |
| 9 | 响应 | 写后在同一事务内用**与详情同一个 include** 读全；成功回填幂等响应、失败释放占位——都随这笔事务一起提交 | `product-detail-row.ts` + `idempotency.complete.ts` | 已成功的写被报成「不存在」 |

## 2. 读命令四形态

| 形态 | 固定要求 | 反例 |
|---|---|---|
| list | 服务端分页（`PageQuerySchema`）+ total，rows 与 total 同一快照（同一 `$transaction([...], { isolationLevel: RepeatableRead })` 里取——READ COMMITTED 两条独立查询会给出「total 说还有、list 空」）；keyword 走 `escapeLikePattern`；行与 DTO 同形、不带聚合列；status 缺省不过滤 | 前端分页；全量下拉 |
| detail | 行不存在报 `NOT_FOUND`，不返回 null | 返回 null 让前端自己判 |
| options | 全量**含停用** + `status`，前端灰显；只读端点不挂幂等 | 只返回启用 → 编辑时静默清空引用 |
| detail | 按 id 单取；行不存在报 `NOT_FOUND` | 拿列表行猜版本 |

## 3. 幂等矩阵

- **必须带键**：create、update（带 version 的）、delete、batch-*、import、单据命令（confirm/void/reverse）。
- **可豁免**：list/detail/options/tree（只读）、ensure（find-or-create 天然收敛）、sort（整组覆盖）；豁免必须登记在第 11 节。
- **导入是两层**：请求键只防「同一份文件重复提交」，行级重复靠自然键 upsert 并逐行回报（§12）。
- **理由**：带 version 的更新 + 响应丢失 = 重试必撞自己刚写出的版本，用户只看到「已被他人修改」，唯一出路是刷新并丢掉表单（坑 164）。
- **客户端**：一次提交意图一个键，失败重试沿用、成功作废；换单（同路由换参数、keep-alive 复用组件）必 `resetSubmitIntent()`（坑 158）。

## 4. 并发与锁

- 令牌只用整型 `version`，禁 `updated_at`；**所有**改状态的写（含作废、批量启停）都推进 version。
- 位置类字段（sortOrder）不进令牌：编辑契约 omit，整组排序只写 sortOrder（坑 138）。
- 唯一性交 DB 唯一索引 + `guardDb`；check-then-act 只作快路径与文案，不作正确性保证。
- 锁序全仓一个方向：**inventories → products**；同类资源按主键升序加锁；同一事务要加第二把锁前，先查它会不会与并发事务成环（坑 173）。
- 唯一键要声明作用域：停用/软删行是否仍占用键，只能靠 partial unique index（`WHERE deleted_at IS NULL`）表达；改硬删或改状态前先回答这个问题（§12）。
- 隔离级别就用默认 READ COMMITTED，不升 SERIALIZABLE；需要跨行一致判定时显式串行化——`pg_advisory_xact_lock`、把判定折进单条 SQL 的 `WHERE`（如 `UPDATE ... WHERE 启用账号数 > 1`）、或让唯一索引裁决。
- 锁强度：商品行 `FOR NO KEY UPDATE`（`FOR UPDATE` 与 FK 的 KEY SHARE 互斥）；树结构写用 `pg_advisory_xact_lock`；「查不到就建」先 `INSERT ... ON CONFLICT DO NOTHING` 再 `FOR UPDATE`（坑 92）。
- 结构写（分类）全部序列化在同一把咨询锁内，所以「比 version → 写/删」之间没有窗口：`delete` 是**锁内比对 version**而不是 `deleteMany({ where: { id, version } })`，`update` 仍用 CAS（`updateManyAndReturn` 的 WHERE 带 version）——两种形态都对，但同一域里要写清用哪一种，别一半一半。
- 异常翻译：P2034/P2010 → `DATA_CONFLICT`；等锁超时、事务超时、池超时三种文案分开；57014 → `REQUEST_TIMEOUT`。

## 5. 事务与审计

- 事务形状只有一种：写方法一律 `withWriteTx(prisma, map, async tx => …)`（`common/crud/write-tx.ts` 把事务 + `businessTxOptions()` + `applyStatementBudget(tx)` + `guardDb` 四件合一）；直接手写 `$transaction(fn)` 等于把 5s 硬编码回去（坑 169）。判据：方法体里出现 `$transaction(async (tx)` 反而不是模板。
- 回填统一 `finishWrite(tx, value)`（`common/crud/complete.ts`）：回填与 return 是同一条，不会「回填了 A 却返回 B」；CAS 空数组的回查、`version_conflict_total` 计数与 `details{currentVersion,expectedVersion}` 统一走 `requireCasRow` / `throwVersionConflict`（`common/crud/cas.ts`），四个域不再各写一遍。
- 事务内不调持 `this.prisma` 的 service 方法（另开池连接，持锁等连接 → P2024）；被调用方一律收 `tx` 参数。
- 审计同事务、不吞错：日志写不进去就整笔回滚；异常明细进 ctx 不进 msg，bigint 先 `String()`（坑 154）。
- **哪些审计必须与业务同事务（2026-11-08 定稿）**：默认全部写命令——凡写业务表且留痕，`opLog.log(entry, { tx })` 与写在同一 `withWriteTx` 内、失败即整笔回滚。范围 = `scripts/check-crud.mjs` REGISTRY 登记的每个写方法：商品/品牌/单位/分类/客户的增删改与批量、`sales_*`、`sale_return_*`、`purchase_*`、`fund_payment_*`、`fund_opening_*`、`stocktake_confirm`/`stocktake_cancel`、`adjust_create`、`product_update_price`、各 `*_delete`/`*_batch_delete`、`user_*`/`change_password`、`brand_ensure`（find-or-create 的建档与审计同事务）。判据：把任一审计挪出事务，`check-crud` 立刻报「缺少审计必须与写同事务」。
- **多事务命令的审计归属**：`product_import` 这类「逐行独立事务（一行坏只坏一行，坑 146）」的命令，审计并不进逐行业务事务，统一写在**最后那笔 `withWriteTx`**（与 `finishWrite` 同事务）；残余 = 收尾审计写失败时商品已建而接口报错，是「审计同事务」与「逐行独立」两条硬约束的取舍，已知并接受。
- **哪些不需要（也不应）与业务同事务**：① 纯读（不写业务、不留痕）；② 认证事件 `login` / `login_failed`——与业务数据无绑定，独立写、失败只计数不阻断登录（审计故障不能把登录挡在门外），故在 `withWriteTx` 之外。除此两类外没有「可异步」的审计：`operation_logs` 只增不改、不分表、不归档。
- 批量写先算「N 取契约上限时事务跑多久」；锁全量一条 SQL + `UPDATE ... FROM (VALUES)` + `INSERT ... VALUES`，语句数与行数无关（坑 125）。
- 批删恒等式：`deleted + skipped.length === attempted`；`deleted` 只认 `deleteMany.count`，`candidates` 只记锁读到的行（坑 134/170）。
- 批量启停（按状态幂等）也要逐行交代「没改成」的原因：`{ updated, skipped: [{ id, reason: 'already' | 'missing' }] }`。只回 `updated:0` 会让「本来就是目标状态」和「行已被删」混成一句话，前端既无法提示刷新、也看不出是数据变了。
- **幂等回填与占位释放也在这笔事务里**：提交后再回填会留「业务已落库、占位仍 pending」的窗口，租约到期被回收即重跑 = 双写（坑 155/156）。
- 事务内回填靠请求上下文取 `(scope, key, requestHash)`（`common/idempotency/idempotency.complete.ts` 的 ALS）；拦截器必须在上下文里**订阅**而不是只建流——`defer(() => run(...))` 会在 `run` 退出后才 subscribe，业务侧静默退化成 no-op（判据：单测断言回填发生在事务提交前）。
- **算增量必须先拿到 CAS 成功，再用 before**：version 单调，`updateManyAndReturn` 返回非空即证明事务外读到的 before 就是写入前那一版，此后同一事务里用它算 `from→to`、库存差值、`dup_key` 是安全的；反过来「先算增量、后 CAS」才是把过期读数固化成变更（坑 92）。CAS 表达不了的跨行聚合才需要锁读或 SQL 原子表达式（`qty = qty + $1`）。
- **审计 detail 只记真变了的字段**：`before/after` 只在 `nameChanged` 时才带，否则只改备注也留一对「改前=改后」的噪声，「detail 里的字段 = 这次确实变更」这个口径就没了。
- **版本冲突要计数**：`metrics.inc('version_conflict_total', { domain })`（标签只放域，不放 id）。没有计数就只能靠用户抱怨来判断要不要动并发设计。

## 6. 契约与校验

- 单行文本用 `requiredTextField`/`nullableTextField`（换行**换成空格**）；textarea 必须 `nullableTextAreaField`（坑 145）；编码走 `normalizeCodeInput` + `isIdentifierCharset`。
- 每个 `z.array` 必须有 `.max()`，值取业务实录量乘两个数量级；Excel 导入类端点 body 只守信封，行内字段服务层逐行 `safeParse`（坑 146）。
- 对象级 `.refine` 只许落在终端 schema；共用 DTO 加字段要核对全部引用端点。
- `message` 给人看、`details` 给程序用；错误码一律取 `ERR.*`，不散写字符串。
- **两种 conflict 的 details 形状统一，别只给文案**：版本冲突带 `{ currentVersion, expectedVersion }`（前端才能「只换令牌、内容不动再点一次」，update 与 delete 都必须带）；重名/停用撞档带 `{ reason: 'archive_disabled_conflict' | 'archive_name_taken', existing: { id, name, status } | null }`（`ArchiveNameConflictDetails`，create/update/ensure 共用）。
- **编辑契约是差量**：`undefined` = 不改、`null` = 清空；前端按 `loadFor()` 基线 diff 出用户真动过的键、只发这些键（程序化回填与格式化不算改动），后端三态合并，禁 `?? null` 折平（坑 163）；diff 出的键集合写进审计 `detail`，审计才答得了「改了哪几个字段」。
- 差量落地样板（品牌，2026-11-05）：`BrandUpdateSchema` 的 `name` 改为 `.optional()`，三字段全缺省由对象级 `.refine` 拒；带 refine 后它是终端 schema（只许 `.extend` 新键），登记在契约包 `tests/schema-tail-safety.test.ts` 的 SEALED 清单，别再往 SPLITTABLE 放。
- **create 必须声明去重键**（编码/单号/业务唯一组合）：它同时是并发双插的防线与幂等占位被回收后重跑的唯一护栏；声明不出去重键的实体，不许承诺「可安全重跑」。

## 7. 原子事实单源

- 快照（审计 before/after）、派生键（`dup_key`/`search_token`）、文本归一（`cleanText`/`toCompareKey`）、金额（`dec`/`round2`）各只有一处实现；写第二份 = 加字段必漏一处（坑 94/149）。
- 服务端替调用方算的值（`nextSiblingSortOrder`、期初库存、单据合计）只许一处实现，新建与编辑共用。
- 合计与库存由服务层算，前端不传不存。

## 8. 单据命令扩展

单据不是 CRUD，是命令集；每个命令 = 九段 + 五条额外约束。

- 状态前置断言：非法转移直接拒（DRAFT→CONFIRMED→VOID），状态与 version 在同一条 CAS 里。
- 行项整体替换：主表持 version，子表不单独发令牌；行数上限走 `ORDER_ITEMS_MAX`。
- 库存副作用只经 `lockStockRows` / `changeStockBatch`，锁序不变。
- 作废 = 反向冲正 + 留痕（铁律 10）；作废也要推进 version，否则编辑方看不见。
- 单号用计数器表原子取号，取号在业务事务外，允许跳号（坑 83）。
- 参考实现：`server/src/modules/purchase/purchase.service.ts` 的 `create`/`update`/`cancel` —— 单号事务外取、写与审计同事务、响应在同一事务内读全（`purchaseInclude`）、版本冲突走 `throwVersionConflict` 带 `currentVersion`、`list` 三查询走 RepeatableRead 同快照；并发证据 `pnpm probe:crud-purchase`。

## 9. 前端镜像

- 列表：筛选变更先清空选择并 clamp 页码；批量前预检上限；写后按「谁读了这份数据」列全失效面（本域 + product + inventory）。
- 表单：dirty 标记 + 装载快照（`baseline`）做 diff——未变字段不进 body、一个字段都没变就不发请求（空保存不该涨版本）+ 提交意图（换单必重置）+ 成功后回填 version 并 markClean。
- 冲突：弹窗给两条真会换状态的路（只重取 version / `loadFor()`）；重取令牌后只重发本次改过的字段（§12），别整份回写；取不到就明说「仍未保存」（坑 164）。
- 失败：`presentFailure` 必须在请求发出**前**声明，事后撤不回 toast（坑 160）。

## 10. 新增一个域时的验收清单

- [ ] 九段分别落在哪个文件哪一行
- [ ] 哪些端点挂了 `@Idempotent()`，豁免的都登记了吗
- [ ] 每个写事务都传了 `businessTxOptions()` 吗
- [ ] 每个 CAS 空数组都区分了 NOT_FOUND 与 VERSION_CONFLICT 吗
- [ ] 审计与写同事务吗（逐行删掉那条日志，整笔会不会回滚）
- [ ] 批量端点有四数恒等式单测吗
- [ ] 最坏交错跑过真并发探针吗（同 version N 并发只 1 成功、失败者不涨版本不留痕；样板 `probe:crud-brand`）
- [ ] 锁序与锁强度与全仓一致吗（grep `FOR UPDATE`）
- [ ] 写后响应是事务内读全、且与详情共用 include 吗
- [ ] 每个 `z.array` 都有 `.max()` 吗
- [ ] 派生键 / 快照 / 归一有没有第二份实现
- [ ] §12 五条红线逐条回答了吗（差量提交 / 不变量清单 / DB 约束 / 批量语义 / 导入行级）
- [ ] create 的去重键是什么？说不出就删掉「可安全重跑」这个承诺
- [ ] `pnpm gate:full` 全绿；`scripts/check-crud.mjs` 的 REGISTRY 里登记了这个域的写方法吗（删掉 CAS 的 `version`、把审计挪出事务、去掉 `businessTxOptions()` 立刻报红）
- [ ] 前端：换单重置、失效面、冲突两条路都验过吗
- [ ] 本域上线前另跑 `docs/acceptance/pre-launch.md`（多副本一致性 / 故障注入 / 观测与压测）

## 11. 豁免登记

- 只读端点（list/detail/options/tree）不挂幂等。
- `ensure`（find-or-create）不挂键：并发结果收敛到同一行。但**建档与审计必须同事务**（否则「建了但无痕」，与 create 同一失败模式），并发收敛靠 DB 唯一索引 + P2002 回读，不靠先查后建。返回的 `created` 只表示「本次调用是否新建」（复用/并发回读/重试都是 false），**不是「恰好一次建档」的凭证**；需要恰好一次的调用方走 create（带幂等键）。
- `sort`（整组覆盖）不挂键：重放结果相同，但仍须整组齐全性校验。
- `category/sort`（树同级整组覆盖）同样不挂键，且必须在 `pg_advisory_xact_lock` 内执行——整组顺序是一个跨行不变量，行级 version 管不到它。
- `options` 一次全量返回（含停用）：**适用到约 500 条档案**（品牌 `searchToken` 约 150–250B/行，200 条约 30–50KB）。触发任一条就升级为「服务端 `take` 上限 + `ids` 补齐已选项」：档案超 500 条、单次响应 > 100KB、打开商品表单出现 > 200ms 可感知卡顿。**不要只加 `take`**——截断会让编辑「引用了被截掉档案」的商品时选项缺失，表单把引用静默清空；这也说明为什么 A 必须配 B。
- 新增豁免必须写进本节并给理由，不接受「先不挂」。

## 12. 并发正确性红线

九段保证「写语句在事务里」；这五条保证「算出来的值、并发下的不变量」不出错。九段少一段是 bug，这五条少一条是丢数据。

- **改只提交改过的字段**：基线 diff 在前端（`loadFor()` 时那份快照），只发用户真动过的键（§6）；整份快照回写 + 「重取令牌再保存」= 静默覆盖他人对其它字段的改动。**同一字段的覆盖允许**（用户意图明确、后来者赢），**不同字段的覆盖不允许**——这是分界，不是「冲突就拦」。§9 的弹窗按这条改。
- **行级 version 管不到跨行不变量**：先列本域不变量（整组排序序号不重、库存合计 = 流水合计、单据金额 = 行项合计、余额 = 单据聚合），逐条指定防线——整组写用 `pg_advisory_xact_lock`、聚合用重算、唯一性用索引；令牌只保证「这一行别被同时改」。
- **每个不变量都要有 DB 约束兜底**：金额/数量非负用 CHECK、状态用枚举、父子用 FK RESTRICT、排序用 `(parent_id, sort_order)` 唯一。应用层校验是把错挡在门外，约束是门锁；库里出现负库存、重复序号，缺的都是这一层。
- **批量端点先声明语义**：全或无（一条冲突整批回滚）或部分成功（200 + 逐条 `{id, ok, code, version?}`，且 `ok + skipped === attempted`）；成功行必须回传新 `version`，否则前端下一次操作必撞冲突；同域只许一种并写进契约，批删恒等式（§5）是「部分成功」的既定形态。
- **导入的幂等是行级**：请求键只防「同一份文件重提」，重试失败行靠自然键 upsert 逐行回报；同键重放旧响应会谎称全部成功。

## 13. 明确不做

- 泛型 `BaseCrudService`：顺序问题藏进基类就查不出来，单据与档案的差异会被挤成 if。
- 代码生成器：一次性生成必然漂移，规范 + 探针才持久。
- 用 `updated_at` 当并发令牌，或用渲染串做相等判断。
- 把单据硬做成 CRUD——它没有「只改一行字段」这种语义。
- 软删/回收站：档案一律硬删 + FK RESTRICT + 快照审计；删错了只能靠备份重建，且快照只够重建主行，级联子行（价格史等）不还原——这是取舍，不是缺陷，别当 bug 追。
- `operation_logs` 归档：只增不改、不归档不分表，`detail` 按 `LOG_DETAIL_PREVIEW_MAX` 裁剪后不可还原；要逐字段还原就读业务侧的价格史/库存流水，不读审计。
