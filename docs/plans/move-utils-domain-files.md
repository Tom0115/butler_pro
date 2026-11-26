# 执行方案：utils 域件归域——common/utils 收为纯通用原子件

> 交给执行 AI 的作业书，一个 commit。审计结论：`common/utils/` 是最后一个"域件混居"目录——7 个文件点名具体业务域（销售取号/行项目/商品断言/品牌检索/分类树/密码），应按 lock-products、archive 套件的既有先例搬回各自域；**不新建任何文件夹**，去处全部是既有目录。搬后 utils 只剩跨域通用原子件（date/date-window/like-escape/name-dup/search-text/wire-id + 哨兵测试），common 至此再无一个点名业务表的文件。
> 纯搬家零行为变化；探针与 e2e 已核实零直接引用；`node --test` 按 glob 发现，测试随迁自动生效。

## 0. 硬约束

1. **写代码不写注释**；只改 import 路径，不改任何逻辑、签名、导出名。
2. 一个 commit，提交前跑绿验证命令。
3. 用 `git mv` 搬（保留历史）；`category-subtree` 依赖 `category-descendants`，两者**同捆**搬 master-data。
4. typecheck 兜出漏改即改，禁止 `as any`。

## 1. 移动清单（7 文件 + 5 测试）

| 源（common/utils/） | 目标 |
|---|---|
| `order-no.ts` + `.test.ts` | `modules/sale/` |
| `order-items.ts` | `modules/sale/` |
| `product-assert.ts` + `.test.ts` | `modules/sale/` |
| `brand-keyword.ts` + `.test.ts` | `modules/product/master-data/` |
| `category-descendants.ts` + `.test.ts` | `modules/product/master-data/` |
| `category-subtree.ts` + `.test.ts` | `modules/product/master-data/` |
| `crypto.ts` | `modules/auth/` |

## 2. 被搬文件内部 import 改写

**modules/sale/（src 下 2 层深）**：
- `order-no.ts`：`'../../generated/prisma-client/client.js'` 深度相同**不变**；`'./date.js'` → `'../../common/utils/date.js'`。
- `order-items.ts`：`'../exceptions/biz.exception.js'` → `'../../common/exceptions/biz.exception.js'`。
- `product-assert.ts`：`'../../common/exceptions/biz.exception.js'`（原文件的绕路写法）→ `'../../common/exceptions/biz.exception.js'`（新深度下恰好直写）；`'./wire-id.js'` → `'../../common/utils/wire-id.js'`。

**modules/product/master-data/（src 下 3 层深）**：
- `brand-keyword.ts`：`'../../generated/...'` → `'../../../generated/...'`；`'./like-escape.js'`、`'./search-text.js'` → `'../../../common/utils/...'`。
- `category-descendants.ts`：无非 @butler import，不动。
- `category-subtree.ts`：`'./category-descendants.js'` 同目录随迁，**不变**。

**modules/auth/**：`crypto.ts` 只 import bcrypt，不动。

## 3. 消费方 import 改写（12 处）

| 消费方 | 改写 |
|---|---|
| `sale/order/sale.service.ts` | `…utils/order-no.js` → `'../order-no.js'` |
| `sale/return/sale-return.service.ts` | 同上 `'../order-no.js'` |
| `sale/order/sale-line-builder.ts` | `…utils/order-items.js` → `'../order-items.js'`；`…utils/product-assert.js` → `'../product-assert.js'` |
| `sale/return/sale-return-line-builder.ts` | `'../order-items.js'`；`'../product-assert.js'` |
| `sale/order/sale-order-support.ts` | `'../product-assert.js'` |
| `sale/return/sale-return-support.ts` | `'../product-assert.js'` |
| `product/item/product-search-core.ts` | `…utils/brand-keyword.js` → `'../master-data/brand-keyword.js'` |
| `sale/order/sale-search-core.ts` | → `'../../product/master-data/brand-keyword.js'` |
| `master-data/master-data-category.service.ts` | `…utils/category-descendants.js` → `'./category-descendants.js'` |
| `inventory/stock/inventory.service.ts` | `…utils/category-subtree.js` → `'../../product/master-data/category-subtree.js'` |
| `product/item/product-query.service.ts` | → `'../master-data/category-subtree.js'` |
| `auth/auth.service.ts` | `…utils/crypto.js` → `'./crypto.js'` |
| `system/user.service.ts` | → `'../auth/crypto.js'` |

（行号允许漂移，判据是 grep 清零见第 5 节；测试文件的 import 同步按 typecheck 报错修。）

## 4. 文档回写（同 commit）

- `server/src/common/README.md`：
  - 「新写命令选入口」里「**取号**（`utils/order-no.ts`）」改为「（`modules/sale/order-no.ts`）」。
  - 补一行：「`utils/` 只收跨域通用原子件（date / like-escape / name-dup / search-text / wire-id）；域件已归域：销售取号/行项目在 `modules/sale/`，品牌检索与分类树在 `modules/product/master-data/`，密码原语在 `modules/auth/`」。
- `docs/conventions/structure.md`：目录树注释若提及 utils 内容则同步（经核实只列目录名，预计零改动；有则按 README 同款措辞）。

## 5. 验收

1. 残留清零 grep（应为空）：
   ```
   grep -rn "utils/order-no\|utils/order-items\|utils/product-assert\|utils/brand-keyword\|utils/category-descendants\|utils/category-subtree\|utils/crypto" server/src
   ```
2. `ls server/src/common/utils/*.ts` 恰剩 7 文件（date / date-window / like-escape / name-dup / search-text / wire-id + 各自测试与 raw-sql-time-sentinel.test.ts，共 12 个 .ts 含测试）。
3. `pnpm gate` + `pnpm --filter @butler/server test` 全绿，贴关键输出。
4. `git show --stat`：12 搬迁文件 + 13 消费方/文档文件。

## 6. 风险

纯搬家，typecheck 全程兜底。最易错点：①`sale-search-core` 的跨模块相对路径（`../../product/master-data/`）；②`order-no` 的 generated 深度恰好不变，别多手改；③README 里取号路径那行别漏（grep 第 5 节不含 README，单独目检）。回滚 = `git revert` 单 commit。
