# common 分层地图

事务与 CAS 相关件呈**严格单向分层**：`crud → db → prisma`（上层 import 下层，禁止反向）。本文件是代码地图（哪个文件是什么、该 import 谁）；写命令九段执行序、锁序依据、防重复提交等**约定见 `docs/conventions/backend.md`（canonical）**。

## prisma/（词汇层：与 Prisma 错误对话）

| 文件 | 职责 |
|---|---|
| `prisma-codes.ts` | 错误分类词汇：P2002/P2025/P2034/40P01/40001/57014 判定谓词，被 withWriteTx 重试/guardDb/过滤器三方共用 |
| `translate-db-error.ts` | 翻译引擎 `translateDbError(e, map)` 纯函数：域级映射（unique/uniqueByField/notFound/fk/fkByField）与系统级兜底（并发→DATA_CONFLICT、等锁/事务/池超时三分文案）一处分档，未映射原样直通；`guardDb()` 是它的事务内语句级一行糖（铁律 13 的 check-then-act 兜底） |

## db/（机制层：事务与锁）

| 文件 | 职责 |
|---|---|
| `write-tx.ts` | 事务内核（一个文件、一份流水线）：**唯一事务入口** `withWriteTx` 线性编排——31s/2s 开事务（> 连接级 statement_timeout 30s，保 57014 先于 P2028）→ 并发冲突重跑整段事务（40P01/40001，≤3 次退避）→ 重试耗尽经 `translateDbError` 单一出口翻译；同文件还有 `TransactionRunner` 类型 + `runInSavepoint`（事务内行级回滚，导入逐行隔离） |

商品行锁在 `modules/product/item/product-lock.ts`、品牌/单位/分类引用锁在 `modules/product/dictionaries/reference-lock.ts`、客户行锁在 `modules/customer/customer-lock.ts`（域件随域走）。

## crud/（模式层：在机制上拼写命令）

| 文件 | 职责 |
|---|---|
| `cas.ts` | 乐观锁机制：唯一真相表 `casMiss`（落空三分类：已删→NOT_FOUND / 版本漂移→冲突带 currentVersion / 版本未动→不变量破坏 DATA_CONFLICT）+ 动词原语 `casExpect`（闸门）/ `casWrite`（条件写命中即返行）/ `casDelete`（条件删）+ 编辑编排器 `casUpdate`（brand/unit/customer 骨架，回查复用 load）；类型单源 `CasDomain` / `CasPatch` / `CasPatchPlan` |
| `audit-detail.ts` | `casAuditDetail`：update 审计 `{changed, before, after}` 快照组装单源 |
| `row-delete.ts` | 单行删除骨架：编排器主线（`toDbId` 唯一入口转换 → `withWriteTx`）+ 锁段 `deleteUnderLock` 一个函数一个出口（锁内读行→`casExpect`→引用预检→删除→`casDelete` 落空分类→审计）；CAS where 由内核组装（id+version 同带），落空回查由 `loadBefore` 派生走外连接（无 reloadVersion 字段）；审计组装单源 `rowDeleteLogEntry`，snapshot 必选；域差异（错误码/文案/标签）全由 spec 注入，调用方=dictionaries 品牌/单位、客户 |
| `batch-delete.ts` + `batch-delete-plan.ts` | 批删骨架（编排器 + 决策层纯函数）：锁内复核引用（`ORDER BY id FOR UPDATE`）→ 只删无引用行 → `{ attempted, deleted, candidates, skipped }`；调用方同上 |
| `batch-status.ts` + `batch-status-plan.ts` | 批量启停骨架（编排器 + 决策层纯函数）：按目标状态幂等，`unchangedIds` 差集单源 → `classifyBatchStatusRows` 一张真相表（`skipped` 分 `already` / `missing`）→ `batchStatusLogEntry` 审计单源；调用方=dictionaries 品牌/单位、客户、商品批量启停 |

档案套件的**写骨架**（`row-delete` / `batch-delete` / `batch-status`）服务 3 个模块，已下沉到本层；`modules/product/dictionaries/` 只剩品牌/单位/分类三域 service + 引用锁 `reference-lock.ts` + 分类树件。`utils/` 只收跨域通用原子件（date / like-escape / search-forms / keyword-query / wire-id）与跨域文案单源（`disabled-message.ts`：档案停用提示，品牌/单位/客户 + 商品导入共用）；响应四字段信封单源在 `utils/response-envelope.ts`（全局过滤器 + 响应拦截器共用，协议形状全仓一处）；域件已归域：销售取号/行项目在 `modules/sale/`，品牌检索（`brand-keyword.ts`，商品检索计划的上游，product/item 与 sale/order 共用）在 `modules/product/item/`，分类树在 `modules/product/dictionaries/`，密码原语在 `modules/auth/`。

## money/（金额域应用侧桥接：内核值函数 + 应用错误语义）

| 文件 | 职责 |
|---|---|
| `values.ts` | `exactNonNegativeMoney` / `exactNonNegativeQuantity`：内核 `exactMoney`/`exactQuantity` 严格两位归一 + 拒负 + `BizException(ERR.VALIDATION.FAILED)`（`${label}不能为负`），返回 canonical 两位文本落库。机制在此、label 策略在调用点（product 价格/阈值、sale 折前金额/单价、inventory 期初库存）；内核与 api-contracts 均不放此件——前者纯函数无 app 依赖，后者 client 也 import。注意数量非负是按字段 opt-in 的值函数，流水 `change_qty` 仍允许负 |

## 新写命令选入口

- **普通 CRUD 写**（重提交防线 = 唯一索引 + version CAS）：走 `withWriteTx`，自动获得事务 + 重试 + P2002/P2025 翻译。
- **单据域大事务**（sale / sale-return / inventory-adjust / import-commit）：同样走 `withWriteTx`（`withBusinessTx` 已于 2026-12-05 退役，全仓唯一事务入口）；事务内个别语句需要专属翻译时用语句级 `guardDb`（fkByField 分流）。
- **编辑类先锁后写**：涉及商品明细先 `lockProductsForEdit`（`modules/product/item/product-lock.ts`，保 P→I 锁序，防 40P01 死锁环）；涉及客户校验用 `lockCustomerRow`（`modules/customer/customer-lock.ts`）。
- **逐行隔离**（导入行级失败不拖整片）：事务内 `runInSavepoint`。
- **取号**（`modules/sale/sale-order-no.ts` 的 `nextSaleOrderNo`）一律在**事务外**独立短事务执行（`OrderNoRootDb` 编译期拒收 `tx`），允许跳号（坑 83/185）。
- **编辑回传 version**：加载后 `casExpect`；标准编辑用 `casUpdate`；显式域写用 `casWrite`、删除用 `casDelete`。
