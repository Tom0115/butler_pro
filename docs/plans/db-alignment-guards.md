# 执行方案：DB 对齐双守卫（契约枚举 ↔ prisma 枚举 + 金额值域 ↔ Decimal 精度）

> 交给执行 AI 的作业书，单个 commit，纯新增测试零生产行为变化。2026-11-22 用户批的调研候选 2+3。无前置依赖，可与 `text-limits-remark-and-guard.md` / `text-limits-customer-user.md` 任意顺序执行（新建独立文件，互不冲突）。
> 危险方向（守卫要拦的）：契约加枚举值而 DB 没加 → PG 22P02 invalid input → 500；内核值域扩而 DB 精度没跟 → PG 22003 numeric overflow → 500。反方向（DB 有、契约无）只造成 wire 拒，安全但也是漂。
> 已核实 9 对真对应（值全部当面对过）：BrandStatus/UnitStatus/ProductStatus/UserStatus/CustomerStatus = enabled+disabled；SalesOrderStatus/SaleReturnStatus = completed+cancelled；SettlementType = cash+credit；PriceTarget = sale+purchase。
> **登记一条排除**：prisma `SalesInvoiceType`（none/general/special，票种三值）与 wire `SALES_INVOICE_STATUSES`（none/invoiced，是否已开票二值）**不是一对**——不同概念轴，禁止将来误配进守卫。

## 0. 硬约束

1. **写代码不写注释**（用户铁律）；只新增一个测试文件，不动任何生产行与 schema。
2. 一个 commit，提交前跑绿第 3 节命令。

## 1. 新增：`server/src/modules/prisma/db-alignment-guard.test.ts`

node:test，无需 DB。两组守卫：

### 1.1 枚举集合相等（9 对，双向）

prisma 侧从 `../../generated/prisma-client/client.js` import 运行时枚举对象（TS enum 编译后即对象），契约侧从 `@butler/api-contracts` import 常量，逐对断言 `Object.values()` 集合**双向相等**：

| prisma | 契约 |
|---|---|
| `BrandStatus` | `BRAND_STATUS` |
| `UnitStatus` | `UNIT_STATUS` |
| `ProductStatus` | `PRODUCT_STATUS` |
| `UserStatus` | `USER_STATUS` |
| `CustomerStatus` | `CUSTOMER_STATUS` |
| `SalesOrderStatus` | `SALES_ORDER_STATUS` |
| `SaleReturnStatus` | `SALE_RETURN_STATUS` |
| `SettlementType` | `SETTLEMENT` |
| `PriceTarget` | `PRICE_TARGET` |

（`SALES_ORDER_STATUS`/`SALE_RETURN_STATUS` 是 `SALE_DOC_STATUS` 的再导出别名，运行时同一对象，直接比对即可。）另加一条**清单封闭**：generated client 导出的全部 `*Status`/`*Type` 枚举恰好等于上表 10 个（含 `SalesInvoiceType`）——新增枚举必须显式登记（配对或注明排除理由），强制一次决策。

### 1.2 金额/数量值域 ↔ Decimal 精度

解析 `../../../prisma/schema/*.prisma`（同 text-width-guard 的读文件手法）：

1. 收集全部 `@db.Decimal(p, s)` 列，断言 `(p,s)` 只允许 `(12,2)` 与 `(5,2)` 两档，且列名含 `price|amount|qty|total` 的必须是 `(12,2)`、含 `rate` 的必须是 `(5,2)`——多档/错档即红（新增 decimal 列必须显式归档）。
2. 内核适配断言（常量名以 `@butler/money-kernel` 的 `constants.ts` 实际导出为准）：`MONEY_MAX_TEXT` 与数量上限文本的整数位 ≤ 10（numeric(12,2) 整数位=10）、`RATE_MAX_TEXT` ≤ 999.99（numeric(5,2) 上界）——内核扩值域而精度没跟时红。

## 2. 文档回写（同 commit）

`docs/conventions/backend.md` 索引段（TEXT_LIMITS 守卫句旁）补一句：「契约枚举与 prisma 枚举的集合相等、金额值域与 Decimal(12,2)/(5,2) 精度，由 `server/src/modules/prisma/db-alignment-guard.test.ts` 双向钉死；`SalesInvoiceType`（票种）与 `SALES_INVOICE_STATUSES`（开票标记）是不同概念轴，不配对。」

## 3. 验证后提交

```
pnpm --filter @butler/server test
pnpm gate
```

commit message 例：`test(prisma): DB 对齐双守卫——9 对契约/prisma 枚举集合相等 + 清单封闭；Decimal 精度两档制 + 内核值域适配断言`

## 4. 验收

1. `pnpm --filter @butler/server test` 全绿（新文件两组 describe），贴关键输出。
2. 故意红两次验证拦截（临时往 `PRICE_TARGET` 期望集里删一个值；临时把一条 rate 列断言改成 (12,2)），改回。
3. `git show --stat`：恰好 2 文件（新测试 + backend.md 一句）。

## 5. 风险

纯新增测试，零生产行为。最易错点：①generated client 的枚举导出名与 prisma schema 枚举名大小写一致（`BrandStatus` 等），import 路径 `../../generated/prisma-client/client.js`；②清单封闭那条如果 generated client 还导出别的 `*Status` 类符号，以实际枚举为准调整集合（判据：`typeof x === 'object'` 且值全 string）——调整后须在 commit message 里说明；③schema 文件相对路径与 text-width-guard 相同（`../../../prisma/schema/`）。回滚 = `git revert` 单 commit。
