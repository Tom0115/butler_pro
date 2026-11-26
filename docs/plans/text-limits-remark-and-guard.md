# 执行方案：remark 家族收编 TEXT_LIMITS + 使用风格成文 + DB 宽度守卫

> 交给执行 AI 的作业书，单个 commit。2026-11-22 用户批的三点：①风格规则成文（"有外部消费者的才起域别名"说破）；②remark 宽度（200/500 字面量散传）收编进 TEXT_LIMITS；③server 侧 TEXT_LIMITS↔DB VarChar 宽度守卫测试。
> **范围边界**：客户域其余字面量（name/contact/phone/address 等 maxlength 与 schema 字面量）**不在本单**——用户未批候选 1 全量收编，禁止顺手扩大。
> 审计版图（已核实）：remark 是三档——档案/行级 200（brand/user/customer/sale-item/adjust 派生 193）、单据与商品 500（sales/sale-return/product/import row）；DB 侧 9 个 remark 列（200×6：brands/users/customers/inventory_records/sales_order_items/sale_return_items；500×3：products/sales_orders/sale_returns）；client 侧 9 处 maxlength 字面量。**一处实锤漂移**：`StockQuickAdjust.vue:255` maxlength=200，但契约实收上限是 `INVENTORY_ADJUST_REMARK_MAX`=193（200−7 前缀扣减），client 比契约宽 7 字——本单顺手修正。

## 0. 硬约束

1. **写代码不写注释**（用户铁律）。
2. **数值零变化**：收编=换来源，任何限长数字不改值（193 的派生关系原样保留，只换基数来源）。
3. 一个 commit，提交前跑绿第 5 节命令；typecheck 兜底，禁止 `as any`。

## 1. 风格规则成文：`docs/conventions/backend.md`

契约包组织 bullet（字段校验器家族那句之后）补：「文本限长单源规则：跨域共用字段进 `core/text-limits.ts` 的 `TEXT_LIMITS`，域内 schema 直接引用，client/server 消费跨域族键也直接引 `TEXT_LIMITS.*`（不起域别名）；域内独有上限走域文件常量（先例 `INVENTORY_ADJUST_REMARK_MAX`，可派生）；`*_NAME_MAX` 类域别名仅用于单实体字段有外部消费者时。TEXT_LIMITS ↔ DB VarChar 宽度由 `server/src/modules/prisma/text-width-guard.test.ts` 双向钉死，改限长必须同改两侧。」

## 2. 契约侧收编（`packages/api-contracts/src/`）

`core/text-limits.ts` 增两键：`remark: 200`、`longRemark: 500`。调用点替换（import 从 `'../core/text-limits.js'` 按文件深度补）：

| 文件 | 行 | 现 | 改 |
|---|---|---|---|
| `customer.ts` | 114 | `'备注', 200` | `'备注', TEXT_LIMITS.remark` |
| `system.ts` | 191、199 | `'备注', 200` ×2 | `TEXT_LIMITS.remark` |
| `master-data/brand.ts` | 47（DTO 内联 `.max(200, …)`） | 200 | `TEXT_LIMITS.remark` |
| `master-data/brand.ts` | 145 | `'备注', 200` | `TEXT_LIMITS.remark` |
| `sales/sale-item.ts` | 40 | `'备注', 200` | `TEXT_LIMITS.remark` |
| `product/product.ts` | 266、322 | `'备注', 500` ×2 | `TEXT_LIMITS.longRemark` |
| `product/import/row.ts` | 26 | `'备注', 500` | `TEXT_LIMITS.longRemark` |
| `sales/sales.ts` | 115、134 | `'备注', 500` ×2 | `TEXT_LIMITS.longRemark` |
| `sales/sale-return.ts` | 90、116 | `'备注', 500` ×2 | `TEXT_LIMITS.longRemark` |
| `inventory/adjust.ts` | 28 | `200 - ADJUST_REMARK_PREFIX_MAX` | `TEXT_LIMITS.remark - ADJUST_REMARK_PREFIX_MAX` |

## 3. client 侧替换（9 处，`TEXT_LIMITS`/`INVENTORY_ADJUST_REMARK_MAX` 从 `@butler/api-contracts` import）

| 站点 | 现 | 改 |
|---|---|---|
| `components/shells/MasterDataPage.vue:698` | `:maxlength="200"` | `TEXT_LIMITS.remark` |
| `pages/inventory/StockQuickAdjust.vue:255` | `maxlength="200"` | `INVENTORY_ADJUST_REMARK_MAX`（修实锤漂移） |
| `pages/product/Brand.vue:603` | `:maxlength="200"` | `TEXT_LIMITS.remark` |
| `pages/product/form/MasterDataCreateModal.vue:76` | `:maxlength="200"` | `TEXT_LIMITS.remark` |
| `pages/system/UserEditModal.vue:144` | `:maxlength="200"` | `TEXT_LIMITS.remark` |
| `pages/customer/CustomerForm.vue`（绑定 remark 的那处，约 :162） | `:maxlength="200"` | `TEXT_LIMITS.remark`（**address 的 200 不动**——非本单范围） |
| `pages/product/Form.vue:252` | `:maxlength="500"` | `TEXT_LIMITS.longRemark` |
| `pages/sale/pos/PosSettlement.vue:130` | `:maxlength="500"` | `TEXT_LIMITS.longRemark` |
| `pages/sale/return/ReturnCreateFooter.vue:44` | `:maxlength="500"` | `TEXT_LIMITS.longRemark` |

## 4. 新增守卫测试：`server/src/modules/prisma/text-width-guard.test.ts`

node:test（随 `pnpm --filter @butler/server test` 跑，无需 DB）。用 `import.meta.url` 相对定位 `../../../prisma/schema/`，readdirSync 读全部 `.prisma` 文件，逐行正则抓 `字段名 String?…VarChar(N)` 与所属 model，然后三组断言：

1. **显式映射六条**：`Brand.name`/`Category.name`/`Unit.name`=50、`Product.code`=32、`Product.name`=100、`Product.spec`=50 ↔ `TEXT_LIMITS.brandName/categoryName/unitName/productCode/productName/spec` 逐条相等。
2. **remark 归属表**（硬编码断言，防 200↔500 互换漏检）：200 族恰好 `{brands, users, customers, inventory_records, sales_order_items, sale_return_items}.remark`、500 族恰好 `{products, sales_orders, sale_returns}.remark`，宽度与 `TEXT_LIMITS.remark`/`longRemark` 相等。
3. **清单封闭**：全部名为 remark 的 VarChar 列恰好 9 张——多一张/少一张都红（新增 remark 列必须显式登记进归属表，强制一次决策）。

import `TEXT_LIMITS` 自 `@butler/api-contracts`（server→contracts 方向合法，上游不读下游）。

## 5. 验证后提交

```
pnpm --filter @butler/api-contracts build
pnpm gate
pnpm test:packages
pnpm --filter @butler/server test
```

commit message 例：`refactor(text-limits): remark 家族收编（remark 200/longRemark 500 两键）+ 风格规则成文 + TEXT_LIMITS↔VarChar 守卫测试；修 StockQuickAdjust maxlength 200→193 实锤漂移`

## 6. 验收

1. `grep -rn "备注', 200\|备注', 500" packages/api-contracts/src` 应为空（adjust 派生常量除外，它已不写裸数字）。
2. `grep -rnE ':?maxlength="(200|500)"' client/src` 仅剩 CustomerForm 的 address 200（范围外保留项）。
3. 守卫测试故意红一次（临时改 `Product.name` 期望值）验证真的能拦，改回。
4. `pnpm --filter @butler/server test` 全绿（含新守卫），贴关键输出。
5. `git show --stat`：约 15 文件（contracts 10 + client 8 处所在文件 + server 测试 1 + backend.md 1，按实际计）。

## 7. 风险

数值零变化，typecheck+既有契约测试双兜底。最易错点：①CustomerForm 两处 200 只改 remark 那处（判据：输入框绑定的字段），address 不动；②守卫测试的 prisma 文件相对路径（`src/modules/prisma/` → `../../../prisma/schema/`），跑不起先 `console.log` 定位再删；③第 6.3 条"故意红"验证后必须改回。回滚 = `git revert` 单 commit。
