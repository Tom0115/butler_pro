# 执行方案：删除幂等层（idempotency-lite）与请求预算体系（request deadline / statement budget / timeout interceptor）

> 交给执行 AI 的完整作业书。系统定位：本地 2-3 人使用，不上线。
> 两套子系统为"不可靠网络 / 生产级负载"设计，本地场景收益趋零，整体删除、不留尾巴。
> 判定依据（已核实）：四个幂等写路径全有 DB 唯一键兜底（`sales_orders.order_no` / `sale_returns.return_no` / 导入 `products.dup_key` / `inventories.product_id` 均为 `@unique`），删幂等层后重复提交最坏收到"已存在"报错，数据不会错。

## 0. 硬约束（违反 = 返工）

1. **写代码不写注释**：不写 `//`、`/** */`，只靠命名自解释（全仓唯一例外 `@butler/money-kernel`，本次不涉及）。
2. **每个可运行可验证的改动单元完成即 git commit**，本方案共 3 个 commit（见各步末尾），提交前手动跑绿对应命令，无钩子兜底。
3. **禁止触碰**：`common/db/tx-retry.ts`、`common/db/savepoint.ts`、`common/db/lock-products.ts`、`common/db/lock-customer.ts`、`common/prisma/guard-db.ts`、`common/prisma/prisma-codes.ts`、`common/crud/cas.ts`、`common/crud/update-with-cas.ts`、`common/logger/process-guards.ts`——这些是并发正确性核心，保留。
4. **保留项（易误删，明确不动）**：
   - `prisma.service.ts` 连接级 `-c statement_timeout=30000 -c idle_in_transaction_session_timeout=60000` 及启动断言——这是连接护栏，不属于请求预算体系。
   - `ERR.SYSTEM.REQUEST_TIMEOUT` 错误码与 `http-exception.filter.ts` 里 57014（语句被 PG 取消）→ `REQUEST_TIMEOUT` 的映射——statement_timeout 仍在，57014 仍会发生。
   - `ERR.SYSTEM.UNAVAILABLE` + 池排队超时分支 + `DB_CONNECT_TIMEOUT_MS` 配置——连接池护栏，保留。
   - `client/src/api/retry.ts` 的 SYSTEM_UNAVAILABLE 自动重试逻辑——保留，只改注释措辞。
5. **admin 账号密码禁止修改**（GUI 自检登录用 `123456`）。
6. **GUI 自检破坏性操作只碰本次自建临时数据**。
7. 迁移流程严格按 `docs/conventions/database.md`（canonical）执行序，下文已摘录关键步骤。
8. 不顺手重构无关代码、不改无关格式。

## 1. 基线信息（动手前核对）

- 最新迁移：`server/prisma/migrations/20261118000068_sale_line_required_values` → 新迁移序号 `20261121000069`。
- 先跑 `git status` 确认工作区干净；全程在 `main` 上小步提交。
- `pnpm --filter @butler/api-contracts build` 在改契约后必须重跑（server typecheck 依赖产物）。

---

## 第一步：删除幂等层（Commit 1）

### 1.1 api-contracts（packages/api-contracts/src）

- `core/constants.ts`：删除 `IDEMPOTENCY_SCOPE` 常量、`IdempotencyScope` 类型及其上方两行说明（「幂等 scope」分隔注释一并删）。
- `core/errors.ts`：SYSTEM 组删除 `IDEMPOTENCY_KEY_REUSED`、`MISSING_IDEMPOTENCY_KEY` 两行及其注释。**保留 `REQUEST_TIMEOUT`、`UNAVAILABLE`**。
- `inventory/adjust.ts`（约 33 行）、`sales/sales.ts`（约 113 行）、`sales/sale-return.ts`（约 86 行）：删除 `idempotencyKey: z.string().uuid(...)` 字段。
- `product/import/commit.ts`（约 19 行）：删除 `idempotencyKey` 字段；文件头注释里"带 idempotencyKey"措辞改为"每片 ≤200 行"。
- 改完跑 `pnpm --filter @butler/api-contracts build`。

### 1.2 server：删除 idempotency-lite 目录

- 整目录删除：`server/src/common/idempotency-lite/`（含 `with-idempotency.ts`、`request-hash.ts`、`idempotency-gc.service.ts`、`with-idempotency.test.ts`）。
- `server/src/app.module.ts`：删 `IdempotencyGcService` 的 import 与 providers 注册。

### 1.3 四个 service 解包（统一模式：prepare 原样提前，work 去掉 `{ response }` 包装）

解包模式（以 `sale.service.ts` create 为例，目标形态）：

```ts
async create(dto: SalesCreateDto, operator: JwtUserPayload) {
  const orderNo = await nextOrderNo(this.prisma, 'sales_orders');
  return withBusinessTx(this.prisma, async (tx) => {
    const customer = dto.customerId != null ? await lockCustomerRow(tx, dto.customerId) : null;
    // ……work 函数体原样保留……
    return await this.querySvc.detail(created.id, tx);
  });
}
```

要点：
- `withIdempotency` 第 4 参 `prepare`（事务外取号/预分配）**原样提前到 `withBusinessTx` 之前执行**——取号仍在业务事务外，这条不变量不破坏。
- work 里 `return { response: X }` 解包为 `return X`。
- 各文件具体差异：
  - `server/src/modules/sale/order/sale.service.ts`：prepare 是 `() => nextOrderNo(this.prisma, 'sales_orders')`，提前为 `const orderNo = await ...`。
  - `server/src/modules/sale/return/sale-return.service.ts`：prepare 是 `() => nextOrderNo(this.prisma, 'sale_return_orders')`，同上。
  - `server/src/modules/inventory/stock/inventory-adjust.service.ts`：无 prepare，直接 `withBusinessTx(this.prisma, async (tx) => ...)`，尾部 `return { response: { afterQty } }` 改 `return { afterQty }`。
  - `server/src/modules/product/import/product-import-commit.service.ts`：先删 `const requestHash = hashIdempotencyRequest(dto);`，再把第 4 参 prepare（`reserveAutoCodes` 独立短事务预分配号段）原样提前执行，`work(tx, reservedCodes)` 的 `reservedCodes` 改用提前执行的结果。
- 四个文件都要清理 import：删 `withIdempotency`、`hashIdempotencyRequest`、`IDEMPOTENCY_SCOPE`；补 `withBusinessTx`（`../../../common/db/business-tx.js`）。
- `withBusinessTx` 签名不变，本次直接可用。

### 1.4 Prisma schema + 迁移（与代码同一个 commit，防漂移）

1. `server/prisma/schema/system.prisma`：删除整个 `model IdempotencyKey`（约 68-81 行）。
2. 在 `server/` 目录执行：`pnpm exec prisma migrate dev --create-only --name drop_idempotency_keys`
3. 生成目录改名为 `20261121000069_drop_idempotency_keys`（日期+序号格式，先 `ls ../prisma/migrations | tail` 复核序号）。
4. 人工审查 SQL：预期只有 `DROP INDEX "idempotency_keys_created_at_idx"; DROP TABLE "idempotency_keys";`；**头部恒有的 5 条 trgm 误报 `DROP INDEX`（brands_name_trgm_idx 等，见 database.md「生成物里恒有的噪音」）必须手删**；多出任何其他 DDL 都要停下排查。
5. 在 `server/` 目录执行 `pnpm exec prisma migrate deploy` 应用到 dev 库。
6. 执行 `pnpm --filter @butler/server exec prisma generate` 重新生成 client（`prisma.idempotencyKey` 从类型中消失）。

### 1.5 探针脚本（server/scripts/）

- 删除：`idempotency-lite-probe.ts`。
- 以下脚本删除 payload 里的 `idempotencyKey` 属性，及随之不再使用的 key 变量：`sale-order-probe.ts`、`sale-last-price-probe.ts`、`sale-return-standalone-probe.ts`、`sale-return-concurrency-probe.ts`、`unit-create-race-probe.ts`、`sale-query-probe.ts`。
- `import-counter-lock-probe.ts`：删 payload `idempotencyKey` 属性 + 尾部 `await prisma.idempotencyKey.deleteMany(...)` 清理行。
- `product-import-v2-probe.ts`：删各 payload `idempotencyKey` 属性 + `usedKeys` 相关的 `prisma.idempotencyKey.deleteMany` 清理逻辑；其中**幂等重放断言的用例（同 key 二次提交期待 replay 结果）整段删除**，其余断言保留。
- `server/package.json`：删除 `probe:idempotency-lite` 条目（约 54 行）。
- 根 `package.json`：`gate:full`（约 41 行）里删掉 `pnpm probe:idempotency-lite` 一项。

### 1.6 e2e

删除以下文件里 payload 的 `idempotencyKey` 属性（及 `write-paths-product-missing.spec.ts` 顶部不再使用的 `UUID` 常量）：
- `e2e/sale-search/sale-search.spec.ts`（20 行）
- `e2e/return-flow/return-flow.spec.ts`（71、88、108、158 行）
- `e2e/write-paths/write-paths-product-missing.spec.ts`（17、36 行 + UUID 常量）
- `e2e/brand-rules/brand-rules.spec.ts`（171、348、368、385 行）
- `e2e/category-rules/support.ts`（249 行）
- `e2e/visual/visual-fixtures.ts`（179、193、204、225、245 行）
- `e2e/out-return-flow/**` 是历史失败报告存档，**不碰**。

### 1.7 client

- `client/src/pages/sale/Pos.vue`：删本地 `idemKeyFor` 函数（约 136 行）与调用处 `idempotencyKey: idemKeyFor(...)`（约 153 行）。
- `client/src/pages/inventory/StockQuickAdjust.vue`：同上（约 129、145 行）。
- `client/src/pages/sale/return/use-return-create.ts`：同上（约 228、255 行）。
- `client/src/pages/product/import/composables/use-import-flow.ts`：删 import（16 行）、`const runId = newImportRunId();`（140 行）、`idempotencyKey: chunkIdempotencyKey(runId, i)`（151 行）。
- 删除整个文件 `client/src/pages/product/import/import-fingerprint.ts`（`chunkIdempotencyKey`/`newImportRunId` 删后已无使用方；`fileFingerprint` 已核实全仓无引用）。

### 1.8 server 单测

- `sale/order/__tests__/sale.service.test.ts`：删 `hashIdempotencyRequest` import、prisma mock 里 `idempotencyKey` 模型桩（约 68、95 行）、各 dto 的 `idempotencyKey` 属性；**重放用例（'k-replay'，约 221-224 行，断言 existing/responseJson 快照返回）整段删除**。
- `sale/return/sale-return.service.test.ts`：删 mock 桩（49、78 行）与 dto 属性；重放相关用例（k3 一类）删除。
- `inventory/stock/__tests__/inventory-adjust.service.test.ts`：删 mock 桩（16、19 行）与 dto 属性（36 行）。
- `product/import/__tests__/product-import-commit.service.test.ts`：删 `hashIdempotencyRequest` import（6 行）、mock 桩（57、66 行）、各 dto `idempotencyKey` 属性；重放/hash 用例（约 148-152 行 'k3'）删除。
- 原则：凡断言"重放命中 / hash 冲突 / P2002 回读赢家"的用例删除；其余业务断言全部保留。

### 1.9 验证后提交（Commit 1）

```
pnpm --filter @butler/api-contracts build
pnpm --filter @butler/server exec prisma generate
pnpm lint && pnpm typecheck
pnpm test:packages && pnpm --filter @butler/server test && pnpm test:client
```
真库探针（需 dev PG）：`pnpm probe:import-v2`、`pnpm probe:import-counter-lock`、`pnpm probe:orderno`、`pnpm probe:inventory`、`pnpm probe:deadlock`、`pnpm probe:validation`，贴出关键输出。
commit message 例：`refactor(idempotency): 删除幂等层 idempotency-lite——本地 2-3 人场景由 DB 唯一键兜底，drop idempotency_keys 表`

---

## 第二步：删除请求预算体系（Commit 2）

### 2.1 整文件删除

- `server/src/common/middleware/request-deadline.ts` + `request-deadline.test.ts`（目录空则删目录）
- `server/src/common/db/statement-budget.ts` + `statement-budget.test.ts`
- `server/src/common/interceptors/timeout.interceptor.ts` + `timeout.interceptor.test.ts`
- `server/scripts/statement-budget-probe.ts`
- `server/package.json` 删 `probe:statement-budget` 条目（约 31 行）；根 `package.json` 的 `gate:full` 删 `pnpm probe:statement-budget`。

### 2.2 `common/db/business-tx.ts` 重写（目标形态）

```ts
import type { Prisma } from '../../generated/prisma-client/client.js';
import { runWithConcurrencyRetry } from './tx-retry.js';

export interface TransactionRunner {
  $transaction<R>(
    fn: (tx: Prisma.TransactionClient) => Promise<R>,
    options?: { maxWait?: number; timeout?: number },
  ): Promise<R>;
}

const DEFAULT_TX_OPTIONS = { maxWait: 2_000, timeout: 31_000 };

export function withBusinessTx<T>(
  db: TransactionRunner,
  work: (tx: Prisma.TransactionClient) => Promise<T>,
  txOptions?: { maxWait: number; timeout: number },
): Promise<T> {
  return runWithConcurrencyRetry(() =>
    db.$transaction(work, txOptions ?? DEFAULT_TX_OPTIONS),
  );
}
```

timeout 取 31s 的理由（写进 commit message，不写代码注释）：必须大于连接级 statement_timeout=30s，让 57014（映射 REQUEST_TIMEOUT，可重试文案）先于 P2028 触发。

### 2.3 调用方改造

- `common/crud/write-tx.ts`：`TransactionRunner` 改从 `../db/business-tx.js` 导入（原来从 statement-budget 导入），其余不变。
- `modules/product/master-data/master-data-category.service.ts`（约 334-341 行）：删 `const budget = businessTxOptions();` 与 `businessTxOptions` import；`txOptions` 的 `Math.max` 舞蹈改为不传 `txOptions`（用默认 31s/2s，比原 10s 下限更宽，`lock_timeout` 的 `set_config` 行保留）。改完必跑 `pnpm probe:category-lock`。
- `modules/product/item/product-suggest.service.ts`（约 34 行）：`withStatementBudget(this.prisma, (db) => ...)` 解包为直接 `return this.suggestWith(this.prisma as unknown as SuggestDb, q, limit);`（按实际代码调整类型断言），删 import。
- `modules/product/item/product-query.service.ts`（约 192 行）：`withStatementBudget(this.prisma, async (tx) => {...})` 解包为直接用 `this.prisma` 执行同一查询体，删 import。
- `scripts/price-lock-probe.ts`（9、84 行）：删 `businessTxOptions` import，`const o = businessTxOptions();` 处直接内联 `{ maxWait: 2_000, timeout: 31_000 }` 或复用 `withBusinessTx` 默认值。

### 2.4 装配与配置

- `server/src/create-app.ts`：删 `requestDeadlineMiddleware`、`REQUEST_TIMEOUT_MS` 的 import 与注册块（约 7-8、55-57 行），`requestIdMiddleware` 保留。
- `server/src/app.module.ts`：删 `TimeoutInterceptor`、`REQUEST_TIMEOUT_MS`、`REQUEST_TIMEOUT_TOKEN` 的 import；providers 里删 `REQUEST_TIMEOUT_TOKEN` 提供者与 `{ provide: APP_INTERCEPTOR, useClass: TimeoutInterceptor }`（ConfigService 若仅为此使用则同步清理 import）。`ResponseInterceptor`、`GlobalExceptionFilter`、`JwtAuthGuard` 保留。
- `server/src/config/configuration.ts`：删 `parseRequestTimeout` 函数、`REQUEST_TIMEOUT_MS` import、返回值里 `requestTimeoutMs` 键（约 31-36、59 行）。`dbConnectTimeoutMs` 保留。
- `server/src/common/logger/request-context.ts`：删 `deadlineAt?: number;` 字段（约 6 行）。

### 2.5 异常过滤器（只删 408 分支，保留 57014 分支）

`server/src/common/filters/http-exception.filter.ts`：
- 删除 `if (status === HttpStatus.REQUEST_TIMEOUT) {...}` 整段（约 80-89 行）——TimeoutInterceptor 下线后无人再抛 408。
- **保留** `isStatementTimeout` 分支（约 117-126 行，57014 → `ERR.SYSTEM.REQUEST_TIMEOUT` + `details.stage`）与 `isPoolConnectTimeout` 分支。
- `http-exception.filter.test.ts`：如有覆盖 408 分支的用例则删；**保留** statement-timeout 用例（约 235-247 行）。

### 2.6 client 注释修正（只改注释文字，不改逻辑）

- `client/src/api/client.ts`（约 11-13 行）：注释里"服务端的请求超时（REQUEST_TIMEOUT_MS = 45s）一定会给出结论"的说法已不成立，改写为：连接级 `statement_timeout=30s` 刹住失控 SQL，客户端 60s 只是外层兜底。`timeout: 60000` 数值不动。
- `client/src/api/retry.ts`（第 8 行）：注释里"SYSTEM_REQUEST_TIMEOUT（预算耗尽）"改为"SYSTEM_REQUEST_TIMEOUT（数据库语句被取消）"，"不能自动重试"的结论保留。

### 2.7 验证后提交（Commit 2）

```
pnpm lint && pnpm typecheck
pnpm --filter @butler/server test
pnpm probe:category-lock && pnpm probe:price-lock && pnpm probe:deadlock
```
commit message 例：`refactor(server): 删除请求预算体系（deadline/statement-budget/timeout 拦截器）——保留连接级 statement_timeout 与池护栏，事务默认 31s/2s`

---

## 第三步：文档回写（Commit 3）

规则：修订即重写，删掉被取代的旧文，不写"（日期 改为…）"；历史进 commit message。

- `docs/conventions/backend.md`：
  - 约 22 行中间件顺序：链条改为 `requestIdMiddleware → useBodyParser`，删"预算必须紧随 requestId"及坑 159 引用。
  - 约 23 行「请求预算」整段重写为一小段「连接级护栏」：PrismaService 连接参数 `statement_timeout=30000` + `idle_in_transaction_session_timeout=60000` + 启动断言；`DB_CONNECT_TIMEOUT_MS`（默认 2000）池排队有界 → `ERR.SYSTEM.UNAVAILABLE` + `details.retryAfterMs`；业务事务统一走 `withBusinessTx`，默认 `maxWait 2s / timeout 31s`（> statement_timeout，保证 57014 先于 P2028 触发并映射 `REQUEST_TIMEOUT`）。
  - 约 70 行执行序表格"守卫"行：删"预算检查（remainingMs <= 0 不启动业务）"部分，只留鉴权。
  - 约 91 行：括号里"服务端幂等键子系统已于 2026-11-08 整体删除"改为"服务端幂等键子系统（含 2026-11-08 的 idempotency-lite 版）已分别于 2026-11-08 / 2026-11-21 整体删除，`idempotency_keys` 表不存在"。
  - 约 156-157 行：重写为"取号在业务事务外（独立短事务），允许跳号（坑 83）；商品导入用 `reserveAutoCodes` 预分配号段后主事务消费"——删掉所有 withIdempotency/prepare/重放措辞。
  - 约 256 行容量上限段：删"请求预算（默认 45s；2026-11-03 起是贯穿守卫与 handler 的单一 deadline…）"部分，保留 `statement_timeout(30s)`、`BODY_LIMIT`、各上限常量清单。
  - 约 266 行档案域长段：删两处"`@Idempotent()`"字样（该装饰器早已不存在，属陈旧表述）。
  - 约 576-584 行：整节删除「F. 创建型写命令的轻量幂等（idempotency-lite）」。
- `docs/conventions/structure.md`：
  - 约 55 行 `probe:import-v2` 描述：删"幂等重放/"四个字。
  - 约 138 行目录树注释：`/ idempotency-lite` 删掉。
- `docs/pitfalls-index.md`：`grep -n "幂等\|idempoten\|预算\|statement\|deadline\|REQUEST_TIMEOUT\|businessTxOptions"` 逐条处置——坑 159（45s 计时洞/预算体系）整条删；坑 169（$transaction 硬编码 5s / businessTxOptions 统一入口）改写为"业务事务一律走 `withBusinessTx`（默认 31s/2s），裸写 `$transaction(fn)` 会把 5s 硬编码回去"；坑 177/184/185 保留坑本体但删掉 `withIdempotency`/prepare/重放机制描述（改为"取号/预分配在事务外独立短事务执行"）。被删条目的历史全文已在 `docs/archive/pitfalls.md`，归档不动。
- `docs/conventions/testing.md` 约 22 行"幂等重放"举例措辞可顺手删（非必须）。
- `server/prisma/migrations/README.md`：约 21 行注记补一句 `idempotency_keys` 已于 `20261121000069_drop_idempotency_keys` 再次删除（该表 2026-11-08 重建过 idempotency-lite 版）。
- `docs/plans/product-import-v2.md`、`docs/archive/**`：历史文档，不动。
- `AGENTS.md`、`docs/REQUIREMENTS.md`、`docs/DEPLOY.md`：已核实无幂等键/预算引用，不动。

commit message 例：`docs: 回写删除幂等层与请求预算体系后的约定文档`

---

## 4. 最终验收（三步全完成后）

1. **残留清零 grep**（在仓库根，结果应为空；命中即尾巴）：
   ```
   grep -rni "idempoten" client/src server/src server/scripts packages/api-contracts/src e2e --include="*.ts" --include="*.vue"
   grep -rn "deadlineAt\|remainingMs\|currentBudgetMs\|withStatementBudget\|businessTxOptions\|applyStatementBudget\|requestDeadlineMiddleware\|TimeoutInterceptor\|REQUEST_TIMEOUT_TOKEN\|requestTimeoutMs\|request-deadline\|statement-budget\|timeout.interceptor" client/src server/src server/scripts
   ```
   （`client/src/api/client.ts` 与 `retry.ts` 注释里的"REQUEST_TIMEOUT"文字属合法保留，不算命中项——grep 用上面的标识符清单就不会误报。）
2. **全量门禁**（需 dev PG）：`pnpm gate:full`（此时链里已不含两个被删探针），全绿并贴出输出。
3. **GUI 自检**（`pnpm dev`，admin / `123456`，全部用本次新建临时数据）：POS 开单成功、退货开单成功、库存快捷调整成功、商品导入小文件提交成功、商品列表/建议下拉/分类管理页正常（读路径解包回归）。
4. 向用户汇报：贴 lint/typecheck/gate:full 关键输出 + GUI 自检结论。

## 5. 风险与回滚

- 每步一个 commit，出问题 `git revert` 单步回退；迁移回滚不做（drop 一张已无代码引用的表，风险可忽略；真要恢复走 `docs/DEPLOY.md` 备份恢复）。
- 最易出错点：① 导入 commit 的 prepare 解包漏掉 `reservedCodes` 传递；② 迁移 SQL 审查漏删 5 条 trgm 误报 DROP INDEX；③ 过滤器误删 57014 分支。三处完成后逐项自查。
