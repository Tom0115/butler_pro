# 手写 SQL 登记册（schema 表达不了的对象）

> **唯一真源（canonical）**：本仓全部迁移里「手写、非 Prisma 生成」的 SQL 对象都登记在这里。
> 判定标准只有一条：**Prisma schema 能表达 → 生成；表达不了 → 手写**。
>
> 维护规则：新增此类对象时必须（1）在新迁移的语句上方加 `-- [#手写 <kind>] <一句话理由>`（人工审查锚点），
> （2）在本文件对应迁移小节加一行、并同步下方「机器可读清单」；`pnpm gate:full` 里的 `probe:schema` 会直查真库核对清单。
> **注意：`#手写` 行内标记不参与自动对账**（旧迁移不可回改、标记不含对象名），只有「机器可读清单 ↔ 真库」进自动校验。
>
> 已应用的旧迁移**不回改**（改内容会破 checksum，见 `migrations.md` 六·1，且改动静默不生效）；
> 所以旧对象只在这里登记，用行号锚点直达查看。

## 为什么需要这份登记册

Prisma schema 是声明式目标态，只表达它能建模的东西。本仓有一批对象只存在于迁移的 raw SQL 里
（表达式索引 / 部分索引 / CHECK / `pg_trgm` 扩展 / 双角色 ACL / 数据回填）。它们的特点是：
**`deploy` 成功 ≠ 对象还在**——一旦丢失，`deploy` 照样绿，只是大小写唯一、全文检索、金额非负、
盘点单互斥、只增表不可篡改这些保证**静默失效**。

历史上这些数字散落在多处文档里，而且已经漂了（实测）：
- 多处写「6 个 `lower()` 大小写唯一」，实际只有 **4 条**（brands / units / categories 父级 / 根级）；
- `20261028000004_product/migration.sql:9` 头注释写「CHECK 5 个」，该文件实际 **0 条**（14 条全在 purchase / sale / inventory / fund）。

所以：**数量以本文件为准，不要再往别处复制数字。**

## 怎么重新核对（判定方法）

```bash
cd server
# 从库反推 schema：脚本里每一条 DROP 对应的对象 = 库里有、schema 没有 = 手写对象
pnpm exec prisma migrate diff --from-config-datasource --to-schema=prisma/schema --script
```

预期只剩 3 条 trgm `DROP INDEX`（坑 61 已知误报）。外加三类**根本不在 diff 里**的对象要人工补：
`pg_trgm` 扩展、双角色 + ACL、数据回填 DML。

`<kind>` 取值：`extension` / `role` / `expr-index` / `partial-index` / `trgm` / `check` / `acl` / `backfill`。

---

## 000001_bootstrap — 地基

| 行号 | 对象 | kind | 为什么手写 | 丢了会怎样 |
|---|---|---|---|---|
| 16-25 | `DO $$` 幂等块：`CREATE ROLE butler_migrate` / `butler_app` | role | 角色不是 schema 模型 | 属主转移与 GRANT 全引用不到角色，迁移链崩、应用连不上或权限全无 |
| 31 | `CREATE EXTENSION IF NOT EXISTS pg_trgm` | extension | Prisma 不管理扩展 | `gin_trgm_ops` 建不出来，全文/模糊检索退化成全表扫 |

## 000004_product — 品牌 / 单位 / 分类 / 商品

| 行号 | 对象 | kind | 为什么手写 | 丢了会怎样 |
|---|---|---|---|---|
| 257 | `brands_name_lower_key` UNIQUE(lower(name)) | expr-index | Prisma 无函数索引语法 | 品牌名大小写变体可重复建档（Chint / chint 并存） |
| 263 | `categories_name_parent_key` UNIQUE(name, parent_id) WHERE parent_id IS NOT NULL | partial-index | Prisma 无部分索引语法 | 同一父级下分类可重名 |
| 269 | `categories_name_parent_lower_key` UNIQUE(lower(name), parent_id) WHERE parent_id IS NOT NULL | expr-index | 函数 + 部分索引 | 同一父级下分类大小写变体可重名 |
| 275 | `categories_name_root_key` UNIQUE(name) WHERE parent_id IS NULL | partial-index | 无部分索引 | 一级分类可重名 |
| 281 | `categories_name_root_lower_key` UNIQUE(lower(name)) WHERE parent_id IS NULL | expr-index | 函数 + 部分索引 | 一级分类大小写变体可重名 |
| 323 | `products_search_text_trgm_idx` GIN(search_text gin_trgm_ops) | trgm | Prisma 无 GIN / opclass 语法 | 商品搜索失去索引，千级 LIKE 全表扫 |
| 341 | `units_name_lower_key` UNIQUE(lower(name)) | expr-index | 无函数索引语法 | 单位名大小写变体可重复（kg / KG 并存） |

> 手写索引的完整清单以文末「机器可读清单」为 canonical；此外的 `brands_name_key`、`products_code_key`、各类 btree 索引都是 schema 能表达的，**算生成**。

## 20261105000031_brand_search_token_trgm — 品牌检索索引

| 行号 | 对象 | kind | 为什么手写 | 丢了会怎样 |
|---|---|---|---|---|
| 6 | `brands_search_token_trgm_idx` GIN(search_token gin_trgm_ops) | trgm | Prisma 无 GIN / opclass 语法 | 品牌列表与下拉关键字检索退化为全表扫，万级行后明显变慢 |

## 20261105000032_brand_name_trgm — 品牌名兜底分支索引

| 行号 | 对象 | kind | 为什么手写 | 丢了会怎样 |
|---|---|---|---|---|
| 6 | `brands_name_trgm_idx` GIN(name gin_trgm_ops) | trgm | Prisma 无 GIN / opclass 语法 | `search_token OR name` 的 OR 缺一条索引分支 → 整条查询退化成 Seq Scan / pkey + Filter，token 索引也白建 |

## 000006_purchase — 采购

| 行号 | 对象 | kind | 为什么手写 | 丢了会怎样 |
|---|---|---|---|---|
| 29 | `purchase_items_amounts_non_negative` CHECK(unit_price >= 0 AND amount >= 0) | check | Prisma 无 CHECK | 采购明细金额负数可落库，报表/对账出负值 |
| 30 | `purchase_items_qty_positive` CHECK(qty > 0) | check | 同上 | 0 或负数量入库 |
| 69 | `purchase_orders_amount_non_negative` CHECK(total_amount >= 0) | check | 同上 | 采购单总额负数 |

## 000007_sale — 销售 / 退货

| 行号 | 对象 | kind | 为什么手写 | 丢了会怎样 |
|---|---|---|---|---|
| 66 | `sale_return_items_amounts_non_negative` CHECK(unit_price/amount/tax_amount >= 0) | check | Prisma 无 CHECK | 退货明细金额负数 |
| 67 | `sale_return_items_qty_positive` CHECK(qty > 0) | check | 同上 | 退货数量 0 或负 |
| 68 | `sale_return_items_rates_in_range` CHECK(tax_rate、discount_rate ∈ [0,100]) | check | 同上 | 税率/折扣率越界（如 150%） |
| 110 | `sale_return_orders_amount_non_negative` CHECK(return_amount >= 0) | check | 同上 | 退货单总额负数 |
| 152 | `sales_order_items_amounts_non_negative` CHECK(unit_price/amount/tax_amount >= 0) | check | 同上 | 销售明细金额负数 |
| 153 | `sales_order_items_qty_positive` CHECK(qty > 0) | check | 同上 | 销售数量 0 或负 |
| 154 | `sales_order_items_rates_in_range` CHECK(tax_rate、discount_rate ∈ [0,100]) | check | 同上 | 税率/折扣率越界 |
| 201 | `sales_orders_amounts_non_negative` CHECK(total_amount/tax_total/discount_amount >= 0) | check | 同上 | 销售单金额负数 |
| 302 | `sale_return_items_search_text_trgm_idx` GIN(search_text gin_trgm_ops) | trgm | Prisma 无 GIN / opclass 语法 | 退货明细模糊搜索退化全表扫 |
| 344 | `sales_order_items_search_text_trgm_idx` GIN(search_text gin_trgm_ops) | trgm | 同上 | 销售明细模糊搜索退化全表扫 |

## 000008_inventory — 库存 / 盘点

| 行号 | 对象 | kind | 为什么手写 | 丢了会怎样 |
|---|---|---|---|---|
| 85 | `stocktaking_items_actual_qty_non_negative` CHECK(actual_qty IS NULL OR actual_qty >= 0) | check | Prisma 无 CHECK | 盘点实数可为负 |
| 218 | `stocktakings_one_draft` UNIQUE((true)) WHERE status = 'draft' | partial-index | Prisma 无部分索引语法 | 同库可同时存在多张 draft 盘点单，互斥失效 → 并发盘点串账 |

## 000009_fund — 资金 / 往来

| 行号 | 对象 | kind | 为什么手写 | 丢了会怎样 |
|---|---|---|---|---|
| 31 | `opening_debts_amount_positive` CHECK(amount > 0) | check | Prisma 无 CHECK | 期初欠款可为 0 或负 |
| 72 | `payments_write_off_non_negative` CHECK(write_off_amount >= 0) | check | 同上 | 核销金额可为负 |

## 000010_grants — 属主与权限（整段手写）

| 行号 | 对象 | kind | 为什么手写 | 丢了会怎样 |
|---|---|---|---|---|
| 23-28 | `ALTER TABLE ... OWNER TO butler_migrate`（只增表与系统表属主转移） | acl | 属主/ACL 不是 schema 模型 | 属主留在 superuser，ACL 形同虚设，只增表可被改删 |
| 31-45 | `REVOKE` / `GRANT`（PUBLIC 撤权 + butler_app 只增表仅 SELECT/INSERT，且在 GRANT ALL 之后重新收紧） | acl | 同上 | 语句顺序错 → 只增表被放开 UPDATE/DELETE；顺序不可换（坑 79） |
| 48-53 | 序列 `USAGE/SELECT` 与 butler_migrate 全量授权 | acl | 同上 | 应用 INSERT 取不到序列 → 建单直接 500 |
| 56-59 | `ALTER DEFAULT PRIVILEGES`（未来新表/序列默认给 butler_app） | acl | 同上 | 下个迁移新建的表 butler_app 读不到 |

## 000011_backfill — 数据回填与建库自检（整段手写 DML）

| 行号 | 对象 | kind | 为什么手写 | 丢了会怎样 |
|---|---|---|---|---|
| 21-56 | 4.1 单号计数器播种（6 条 `INSERT ... ON CONFLICT DO UPDATE`，按存量单号取最大序号） | backfill | 数据动作，schema 不表达 | 新计数器从 1 起与历史单号撞号；取号重复 |
| 59-71 | 4.2 `inventory_records` 多态引用回填（`biz_type` 拆叶子值 / `biz_id` 回填） | backfill | 同上 | 历史流水 biz_type 串档（进货冲正显示成销售单等） |
| 74 | 4.3 `operation_logs.module` 归一（`partner` → `customer`） | backfill | 同上 | 旧 module 值按新码搜不到 |
| 77-97 | 4.4 建库自检 `DO $$`（只打印各对象计数，不阻断） | backfill | 诊断脚本 | 无阻断；只是少了建库时的对象数量自查 |

## 20261028000012_normalize_name_whitespace — 名称内部空白归一（整段手写 DML）

| 行号 | 对象 | kind | 为什么手写 | 丢了会怎样 |
|---|---|---|---|---|
| 20-91 | 预检 `DO $$`（归一为空 / 归一后重名则 RAISE 中止）+ `UPDATE brands/units/customers/categories` 的 name 归一 | backfill | 数据回填，schema 不表达 | 存量含内部多空白的名称仍不被唯一索引视为等价（「正        泰」vs「正 泰」），写入口虽已归一但旧行仍可分裂重档 |

## 20261028000013_renormalize_name_whitespace — 名称归一二次回填（整段手写 DML）

| 行号 | 对象 | kind | 为什么手写 | 丢了会怎样 |
|---|---|---|---|---|
| 25-61 | 预检 `DO $$`（归一为空 / 归一后重名则 RAISE）+ 按【当前】`normalizeNameText`（今 `toSingleLine`）口径重跑 brands/units/customers/categories 的 name（`expr` 变量单一真源，预检 A/B 与 UPDATE 共用） | backfill | 数据回填，schema 不表达 | 存量名称停在旧口径（制表/换行被删、ZWJ/ZWNJ 被删），与新建/比对分叉；残留 C0/C1 控制符的名字仍可能二次分裂 |

## 20261028000016_inventory_biz_type_check — 库存流水业务类型受控枚举

| 行号 | 对象 | kind | 为什么手写 | 丢了会怎样 |
|---|---|---|---|---|
| 3-5 | `inventory_records_biz_type_check` CHECK(biz_type ∈ init/purchase_in/sale_out/sale_return/stocktake/adjust/reverse_sale/reverse_purchase/reverse_return) | check | Prisma schema 无 CHECK 语法 | 库存流水 biz_type 可被写入任意脏值（拼写不一致），报表按类型分组漏算、单号跳转分派失败 |

## 20261028000022_product_code_lower_key — 商品编码大小写唯一

| 行号 | 对象 | kind | 为什么手写 | 丢了会怎样 |
|---|---|---|---|---|
| 8 | `products_code_lower_key` UNIQUE(lower(code)) | expr-index | Prisma 无函数索引语法 | 同一编码的大小写变体可各自建档（`PROBE-CASE-1` / `probe-case-1` 并存），检索里两条外观完全相同、对账时分不清是哪一条 |

## 20261028000024_name_lower_keys — 客户名 / 角色名 / 用户名大小写唯一

| 行号 | 对象 | kind | 为什么手写 | 丢了会怎样 |
|---|---|---|---|---|
| 10 | `customers_name_lower_key` UNIQUE(lower(name)) | expr-index | Prisma 无函数索引语法 | `ABC公司` 与 `abc公司` 可并存，赊账按 `customer_id` 聚合把同一客户拆成两份，对账看着凭空少钱 |
| 11 | `roles_name_lower_key` UNIQUE(lower(name)) | expr-index | 同上 | 角色名大小写变体可并存（`Admin` / `admin`），权限分配挂到不同角色 |
| 12 | `users_username_lower_key` UNIQUE(lower(username)) | expr-index | 同上 | 用户名大小写变体可并存；登录按 lower 比对后同一个账号出现两条候选，`findFirst` 结果不确定 |

---

## 附：不算手写（容易误判，别标记）

以下都是 Prisma schema 能表达、由 `migrate` / `pg_dump` 生成的普通 DDL：

- 所有 `CREATE TABLE` / 列 / 默认值 / `CREATE SEQUENCE`
- 所有枚举 `CREATE TYPE`（枚举在 schema 里，属生成；只是集中建在 000002 以保排序）
- 普通 btree 索引与普通唯一索引：`brands_name_key`（`@unique` 生成，即上一轮说的冗余索引）、`products_code_key`、`roles_name_key`、`users_username_key`、各 `*_id_idx` 等
- 全部外键 `ADD CONSTRAINT ... FOREIGN KEY`
- `error_aggregates` 表（虽起源于手写，但 `system.prisma:131` 已有 `model ErrorAggregate`，按生成处理）

---

## 机器可读清单（`pnpm probe:schema` 的唯一数据源，canonical）

下面这段标记块是探针的数据源。**新增 / 删除任何手写对象，必须同步改这里**；
上面的人读表供人看，两边的名字由探针交叉核对（只加清单不写表 → 探针红）。
每行 `<kind> <name>`，`kind ∈ { index, check, extension, role, append_only }`。

<!-- handwritten-manifest:start
index brands_name_lower_key
index brands_search_token_trgm_idx
index brands_name_trgm_idx
index categories_name_parent_key
index categories_name_parent_lower_key
index categories_name_root_key
index categories_name_root_lower_key
index units_name_lower_key
index products_search_text_trgm_idx
index products_code_lower_key
index customers_name_lower_key
index roles_name_lower_key
index users_username_lower_key
index sale_return_items_search_text_trgm_idx
index sales_order_items_search_text_trgm_idx
index stocktakings_one_draft
check inventory_records_biz_type_check
check opening_debts_amount_positive
check payments_write_off_non_negative
check purchase_items_amounts_non_negative
check purchase_items_qty_positive
check purchase_orders_amount_non_negative
check sale_return_items_amounts_non_negative
check sale_return_items_qty_positive
check sale_return_items_rates_in_range
check sale_return_orders_amount_non_negative
check sales_order_items_amounts_non_negative
check sales_order_items_qty_positive
check sales_order_items_rates_in_range
check sales_orders_amounts_non_negative
check stocktaking_items_actual_qty_non_negative
extension pg_trgm
role butler_migrate
role butler_app
append_only inventory_records
append_only operation_logs
handwritten-manifest:end -->

## 阶段二（已实现）：`pnpm probe:schema`

为什么**不**用 `prisma migrate diff` 当判据：实测它只报 3 条 trgm `DROP INDEX`，对
`lower()` / 部分唯一、14 条 CHECK、双角色 ACL **完全看不见**（它们不在 schema 建模范围内，diff 直接忽略），
靠 diff 只能覆盖 3/24 → 假绿。所以探针改为**直查 `pg_catalog` 真库**，并挂进 `pnpm gate:full`：

1. **对象集合对账（双向相等）**：库里所有「表达式索引 / 部分索引 / trgm 索引」（`pg_index.indexprs`
   或 `indpred` 非空、或含 `gin_trgm_ops`）+「CHECK 约束」+「非 plpgsql 扩展」必须与清单**完全相等**：
   库里多出未登记对象 → 红（新迁移偷偷加了没登记）；清单有而库中没有 → 红（对象被丢了）。
   `role` 只做「必须存在」单向校验（系统角色太多，无法有意义地判多余）。
2. **ACL / 只增表不变量**：每张 public 表 `butler_app` 有 SELECT；`append_only` 表 INSERT 有、
   UPDATE/DELETE 无、属主是 `butler_migrate`；其余表 INSERT/UPDATE/DELETE 齐；所有序列
   `butler_app` 有 USAGE。
3. **清单自洽**：清单每个名字必须出现在本文件正文（防止只加清单、忘了写人读表）；
   并设下限计数自检，防止解析器失效时静默放过。

脚本：`server/scripts/schema-drift-probe.ts`（只读）；`--manifest=<path>` 可指向替代清单（自测 / CI 用）。
检查器与被检查对象不能是两份手写（`docs/pitfalls.md:850` 的教训）。
