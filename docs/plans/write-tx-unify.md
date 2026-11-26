# 执行方案：写事务链路统一——文书/库存/导入/用户域全部收口 withWriteTx

> 交给执行 AI 的作业书，6 个 commit，按风险低→高排序，每步可独立回滚。审计基线（2026-11-23）：写链路现存 5 种形状——①CRUD 域 withWriteTx（guardDb 包整段，目标形状）；②文书域 withBusinessTx + 语句级 guardDb（sale 4 法 / sale-return 3 法）；③adjust / import-commit 用 withBusinessTx 无 guard；④`withSaleWriteTx`/`withSaleReturnWriteTx` 是 withBusinessTx 的别名转发，名不副实；⑤user.service 4 法与 auth.changePassword **完全无事务**、审计写在语句外（backend.md 第 119 行声称 user_\*/change_password 审计同事务，与实现相悖）。
> 行为收益三条：被 guard 的主语句 P2034 回到「先重试 3 次再翻译」；事务级 P2028/P2034 与 outbound/changeStock/opLog 等未包语句的失败进 guardDb 分档文案 + context 日志（原直落全局通用文案）；user 域消灭「已写无痕」窗口。
> **豁免清单（不许顺手统一）**：import 的 `reserveAutoCodes` 号段短事务保留 withBusinessTx；login/login_failed 审计保持事务外（backend.md 122 已定稿）；取号（nextOrderNo/nextAutoCode）保持事务外；31s/2s 全局预算不动。

## 0. 硬约束

1. **写代码不写注释**；只改错误处理包裹层，**不改任何锁序、语句顺序、事务边界**——sale 系单测的 SQL 顺序断言（lock < snapshot < insert/changeStock）是这条的判据，红了说明手滑。
2. 一步一 commit，提交前 `pnpm gate` 绿；涉及 sale/product 域的步骤另跑对应 `probe:*`（见第 4 节）。
3. FK 分档以真库约束名为准（已核对 `0_init_6_sale`/`0_init_7_inventory` migration.sql，见 1.2 表），不许靠猜。

## 1. 事实基线

### 1.1 迁移面（文件 × 方法）

| 文件 | 方法 | 现状 |
|---|---|---|
| `sale/order/sale.service.ts` | create/update/cancel/invoiceUpdate | withBusinessTx 或别名 + 内层 guardDb×4 |
| `sale/return/sale-return.service.ts` | create/update/cancel | 同上，内层 guardDb×3 |
| `inventory/stock/inventory-adjust.service.ts` | create | withBusinessTx 无 guard |
| `product/import/product-import-commit.service.ts` | commit | withBusinessTx 无 guard（行级 savepoint 的 BizException 在循环内 try/catch 消化，不会误进 guard） |
| `system/user.service.ts` | create/update/resetPassword/toggleStatus | 无事务，guardDb 语句级，审计在外 |
| `auth/auth.service.ts` | changePassword | 无事务，审计在外；login/login_failed 豁免不动 |

### 1.2 FK 约束名 → 合并 guard 分支命中核对

合并后的 fkByField 分支：`product` / `customer` / `creator|operator|user`（三分支并一个判断）/ `sales_order`：

| 真库约束名 | 命中 | 备注 |
|---|---|---|
| sales_order_items_product_id_fkey | product ✓ | |
| sales_orders_customer_id_fkey | customer ✓ | |
| sales_orders_creator_id_fkey | creator ✓ | |
| sale_return_orders_operator_id_fkey | operator ✓ | |
| sale_return_orders_sales_order_id_fkey | sales_order ✓ | 退货关联原单 |
| sales_order_items_sales_order_id_fkey | sales_order ✓（顺带） | 不可达：单头同事务先建 |
| inventory_records_operator_id_fkey | operator ✓ | 迁移后新进分档，净收益 |
| sale_return_items_return_order_id_fkey | 未命中→fk 兜底 | 不可达，接受 |
| operation_logs | 无外键（仅 pkey） | 无影响 |

### 1.3 check-crud REGISTRY 漂移

文档声称 REGISTRY 覆盖 `sales_*`/`sale_return_*`/`adjust_create`/`product_import`/`user_*`/`change_password`，实际只登记 11 个 CRUD 文件（product/customer/master-data）。本方案第 6 步入册后陈述成真。

## 2. Commit 划分

**C1 test(crud)：内核顺序钉子**。`crud-kernel.test.ts` 补两条：假 db 前两次抛 P2034、第三次成功 → withWriteTx 返回业务值而非 BizException（钉「先重试后翻译」）；抛 P2002 → 不重试、直接翻成登记的 BizException。纯新增。

**C2 refactor(sale)：两域 fkGuard 合一**。`saleOrderFkGuard`（order/sale-order-support.ts）与 `saleReturnFkGuard`（return/sale-return-support.ts）合并为一个——以 return 版为基座（它是超集：多 operator、sales_order 分支），挪到 `sale/` 共享处，分支按 1.2 表。对 sale 域新增的 operator/sales_order 分支不可达，零行为差异。两 service 改 import。

**C3 refactor(sale)：sale.service 4 方法迁移**。`withBusinessTx`/`withSaleWriteTx(this.prisma, work)` → `withWriteTx(this.prisma, guard, work)`，guard = 合并版 fkGuard（各命令 notFound 映射原样保留），删内层 guardDb 包裹。

**C4 refactor(sale)：sale-return.service 3 方法迁移**，同 C3；**删除** `withSaleWriteTx`（sale-order-support.ts）与 `withSaleReturnWriteTx`（sale-return-support.ts）两个别名转发。

**C5 refactor(inventory/product)：adjust + import 主事务迁移**。adjust.create → `withWriteTx(this.prisma, { context: 'adjustCreate' }, …)`；import-commit 主事务 → withWriteTx（context 自定），`reserveAutoCodes` 那笔 withBusinessTx **保留**。

**C6 refactor(system/auth)：user/auth 迁移**。user 4 法与 changePassword → `withWriteTx`，opLog.log 传 `{ tx }` 进同事务（兑现 backend.md 119 的声称）；bcrypt hash **预计算后再开事务**（慢操作不占事务连接）；update/toggleStatus 的 before 读与「最后一个启用账号」计数判定挪进事务内（消 check-then-act 窗口与快照污染）。login/login_failed 不动。

## 3. 文档回写（并入 C6 或单独 C7）

- backend.md：九段第 5 段、12 节「事务形状只有一种」段补一句「文书/库存/导入/用户域已于 2026-11-23 收口」；119 段 REGISTRY 范围陈述核对成真；「先读后比只作快路径」段不变。
- `docs/pitfalls-index.md` 后端组顶部补一行：**194** 文书域 guard 语句级→整段（P2034 重试顺序回归）+ user 域无事务审计在外（已写无痕窗口）→ 全部收口 withWriteTx；判据见第 4 节。

## 4. 验收（C6 后一次跑全）

1. 残留清零 grep（应为空）：`grep -rn "withSaleWriteTx\|withSaleReturnWriteTx" server/src`；`grep -rn "guardDb(" server/src/modules/sale server/src/modules/inventory server/src/modules/product/import server/src/modules/system server/src/modules/auth`。
2. `grep -rn "withBusinessTx(" server/src/modules` 仅剩 product-import-commit.service.ts 的 reserveAutoCodes 一处。
3. `pnpm --filter @butler/server test` 全绿（重点：sale/sale-return 的 SQL 顺序断言、crud-kernel 新钉子），贴关键输出。
4. `pnpm probe:deadlock`（不预期变化，证明迁移没引入新锁环）+ `pnpm gate:full`。
5. check-crud 红转绿对照：临时删任一迁移方法的 withWriteTx → 检查必红，改回。
6. `git show --stat` 逐 commit 核对改动面与第 2 节一致。

## 5. 风险与回滚

最易错点：①C2 合并 guard 时漏带 `sales_order` 分支（退货关联原单的文案会退兜底）；②C3/C4 迁移时手滑动了语句顺序（单测顺序断言兜底）；③C6 把 hash 写进事务（占连接 31s 预算）；④import 主事务时长不变是预期——若 gate 里 import 探针变慢，说明误把号段预分配搬回了主事务。回滚 = 逐步 `git revert`，各 commit 互不依赖行为（C3 依赖 C2，C4 依赖 C2，其余独立）。

## 6. 明确不做

不加回幂等键子系统；不把取号搬回事务内；不给 guardDb 加「识别 BizException 再重试」（顺序问题用包裹层次解决）；不为单域开事务超时特例；purchase 模块落地时照 C4 后的形状直接接（域包装 + fkGuard 基座），零新决策。
