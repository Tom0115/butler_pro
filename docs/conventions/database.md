# 数据库迁移与手写 SQL（canonical）

> 本文件合并原 migrations.md 与 handwritten-sql.md；改动表结构前必读。

## A. 迁移规范（原 migrations.md）


> **写任何迁移之前先读本文件**。命令、模板、验收判据、红线都在这里（canonical）。
> 踩坑全史见 `docs/archive/pitfalls.md` 坑 61 / 61b / 61c / 61d / 199；迁移目录自身的清单见
> `server/prisma/migrations/README.md`。
> 本仓是单人开发 + 单一 dev 库（无生产库、不换操作设备），所以迁移史可以 squash
> （现行基线 = 2026-11-23 二次 squash 的 8 个 `0_init_*` 文件，70 个历史迁移并入）；
> 但 schema 表达不了的对象（18 个 CHECK、13 个手写索引、pg_trgm、双角色 ACL）必须保全，
> 逐项清单见本文件 B 节（canonical）。

### 一、一条铁律：执行序 = 目录名字典序

Prisma 按 `prisma/migrations/` 下**目录名字典序**执行，`_prisma_migrations.migration_name` 同序。

基线是 8 个 `0_init_<N>_<域名>` 文件，**序号 N 显式承载执行序——域名不参与排序**
（`0_init_customer` 曾因字典序排到 `0_init_enums` 之前，空库 deploy 炸 42704，坑 199）。

增量迁移命名 `<日期><6位序号>_<域名>_<动作>`（例 `20261124000001_product_add_xxx`）：

- 日期开头的名字字典序**永远大于** `0_init_*` 基线 → 「生成物排到基线之前、已有库 deploy 假绿」
  的坑 61d 失败形态已结构性消灭；
- `migrate dev --create-only` 生成的是「当天日期 + 当前时刻」（例 `20261123141252_add_xxx`），
  时刻不承载业务顺序意图，仍要改名——当天日期 + 6 位当日序号（000001 起、同日递增）；
- 重命名必须在**首次 deploy 之前**——账本按名字记账，已应用的迁移改名后 `status` 会报
  "The last common migration is ..." + "...not found locally"。

### 二、标准动作（加字段 / 加表 / 改约束）

```bash
cd server

# 1) 只导出 SQL，不执行
pnpm exec prisma migrate dev --create-only --name add_xxx_field

# 2) ★ 重命名（语义标注）：把「当天日期+时刻」换成 当天日期+6位当日序号
mv prisma/migrations/20261123141252_add_xxx_field \
   prisma/migrations/20261123000001_product_add_xxx_field

# 3) ★ 人工审查 SQL，删掉恒有的 4 条 trgm DROP INDEX（坑 61）

# 4) 应用
pnpm exec prisma migrate deploy

# 5) 三条验收（第五节）
```

**生成物里恒有的噪音**：每次 `--create-only` 的头部都是这 5 条 `DROP INDEX`——

```
brands_search_text_trgm_idx / customers_search_text_trgm_idx / products_search_text_trgm_idx / sale_return_items_search_text_trgm_idx / sales_order_items_search_text_trgm_idx
```

它们是 schema 外手工建的 trgm GIN 索引，Prisma 当漂移处理。**必须删**，删了才算审查过。
若无真实 schema 变更，生成物**只有这 5 条** → 说明这次不需要迁移，删掉整个目录，不要留空迁移。

### 三、新对象用哪个身份建（决定应用能不能读到）

三个角色：`butler`（superuser，dev 直连它）、`butler_migrate`（表属主，迁移用）、
`butler_app`（应用账号，非属主，ACL 才真生效）。`butler_migrate` 名下建的对象走
`ALTER DEFAULT PRIVILEGES`，**自动**拿到 `butler_app` 的权限；超级用户名下建的不行。

实测四种情形：

| 写法 | 结果 |
|---|---|
| `SET ROLE butler_migrate;` 再 CREATE TABLE | 属主 butler_migrate，butler_app 的 SELECT/INSERT/UPDATE/DELETE 与序列 USAGE **全 true（自动，不用写 GRANT）** |
| 直接用超级用户 CREATE TABLE | 属主 butler、ACL 空、butler_app **全 false**（应用读不到，须补 ALTER OWNER + GRANT） |
| `SET ROLE butler_migrate` 下 ALTER 老表 | `ERROR: must be owner of table customers`（老表属主是 butler） |
| `SET ROLE butler_migrate` 下 `ALTER TYPE ... ADD VALUE` | `ERROR: must be owner of type "ProductStatus"`（enum 属主都是 butler） |

→ **混合模板**（实测通过：新表 owner=butler_migrate、butler_app 四项全 true、老表加列成功）：

```sql
-- 新建对象：借 butler_migrate 的身份，默认权限自动授予 butler_app
SET ROLE butler_migrate;

CREATE TABLE "things" (
  "id"     BIGSERIAL PRIMARY KEY,
  "name"   VARCHAR(100) NOT NULL,
  "amount" DECIMAL(14,2) NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX "things_name_lower_key" ON "things" (lower("name"));
ALTER TABLE "things" ADD CONSTRAINT "things_amount_non_negative" CHECK ("amount" >= 0);

RESET ROLE;

-- 改已有表 / 改枚举：必须恢复超级用户身份
ALTER TABLE "customers" ADD COLUMN "xxx" VARCHAR(20);
ALTER TYPE "ProductStatus" ADD VALUE IF NOT EXISTS 'xxx';
```

### 四、表设计口径（派生列与默认值，2026-11-26 收敛）

- **派生列可空性 = 源列可空性 + 写入器保证**：源必填且归一函数恒产非空 → 派生列 NOT NULL
  （`name`→`name_norm`、`search_text`；`products.name_norm` 曾是全库唯一可空 name_norm，已收紧）；
  源可空 → 派生可空（`spec`→`spec_norm`），不给缺值行造假值（`''`/哨兵）钉 NOT NULL。
- **内容列「null = 无」禁 `''` 表缺失**（`aliases`/`remark`，写入器保证 null，验收含 `''` 计数检查）；
  唯一性归判重键（`dup_key`、字典 `name_norm` unique），检索派生列不背 unique（同名不同规格合法）；
  DB `@default` 仅兜底不承载业务语义（如 `status @default(enabled)`，语义源在服务层 create 收口点）。

### 五、数据迁移与枚举加值

- **数据迁移必须幂等**：带 `WHERE` 谓词或 `ON CONFLICT ... DO UPDATE`，空库上 no-op
  （先例见 git 历史 `20261028000011_backfill`：单号计数器播种 / biz_id 回填 / 日志 module 纠正）。
- **SQL 算不出来的回填要拆成三步，并让第二步的失败自解释**：归一化（剥不可见/全角折半角/拼音）只有 JS 实现，
  用 SQL 近似回填会让派生列与运行时口径分叉、约束静默失效。形态是：
  ① 迁移只 `ADD COLUMN`（可空）→ ② 应用侧脚本回填（幂等、只填 NULL 行）→ ③ 迁移收紧 `SET NOT NULL` + 建唯一索引。
  **升级已有库时 `migrate deploy` 会在 ③ 处失败**（存量行还没填），所以 ③ 里要放一段 `DO $$ ... RAISE EXCEPTION` 的哨兵，
  把话说明白（「请先跑 db:backfill:xxx」），否则运维只看到一句 `null value in column`。
  先例见 git 历史（`20261102000027/28_product_dup_key`，坑 149）；squash 基线把历史三步法包袱消化成
  「建表即 NOT NULL + 唯一索引」，但**未来对已有数据的库**加派生列约束时三步法与哨兵仍然适用。
- **派生列回填必须条件写（坑 215）**：脚本「读快照 → 重算 → 写回」只按 `WHERE id = $1` 覆盖，
  与在线改名/改规格并发时会把业务写侧刚重算的新值写回旧值（检索失效、`dup_key` 与业务列脱耦）。
  条件谓词是**要写的那个派生列**的旧值（`AND <col> IS NOT DISTINCT FROM <读取到的值>`，可空列必须用它而非 `=`），
  不是 `version`（整行令牌会把无关字段变更整行跳过，且脚本不能涨版本）；0 行即计入 skipped 并提示重跑（幂等）。
  Prisma 侧用 `updateMany` + `where` 带旧值（单行 `update` 在行被并发删除时抛 P2025 打断整批）。
  判据 `scripts/check-backfill-derived-guard.mjs`（挂 `pnpm lint`）。
- **枚举加值不要显式 `BEGIN; ... COMMIT;`**：新值在同一事务里不可用，
  `CREATE TABLE ... DEFAULT '新值'` 报 `ERROR: unsafe use of new value "x" of enum type "..."`，
  `HINT: New enum values must be committed before they can be used.`
  不写 BEGIN 时 Prisma 不包事务，同文件里紧接着使用**可以成功**（实测）；更稳的做法是
  **加值单独一个迁移**，用值的 DDL 放后一个。
- **roles 表已整体删除（2026-11-22）**：角色自 2026-11-02 起就不参与判定（无权限码），登录极简化把
  `roles` + `users.role_id` + `users.must_change_password` 一并 DROP；squash 基线已不含其建表语句
  （git 历史 `20261122000070_auth_simplify` 可考）。
- **名称归一 SQL 必须逐字对齐 `core/text-clean.ts` 的 `toSingleLine`（旧名 `normalizeNameText`）口径**：
  历史上两次存量回填（2026-10-28，git 历史可考）曾因口径分叉（制表/换行删除 vs 转空格、ZWJ/ZWNJ 删除 vs 保留）
  造成「输入侧存什么」与「比对侧比什么」分叉——视觉同名、判重对不上，被误并的名字只能人工订正。
  未来任何名称归一 SQL 都必须逐字对齐当时的 `normalizeNameText`。

### 六、验收判据（"deploy 成功"不算通过）

三条都要绿：

```bash
cd server

# a) 账本一致
pnpm exec prisma migrate status        # 期望 "Database schema is up to date!"、N migrations found

# b) 全新空库能从头建成 —— 唯一能暴露"新迁移排序在基线之前"的路径
docker exec butler-postgres psql -U butler -d postgres -c 'CREATE DATABASE vfy;'
DATABASE_URL='postgresql://butler:<pwd>@localhost:5432/vfy?schema=public' \
  pnpm exec prisma migrate deploy

# c) 全对象快照与 dev 库逐项一致 —— 兜住 schema 表达不了的对象
docker exec -i butler-postgres psql -U butler -d butler -q -t -A -f - < ../scripts/db-snapshot.sql > /tmp/dev.txt
docker exec -i butler-postgres psql -U butler -d vfy    -q -t -A -f - < ../scripts/db-snapshot.sql > /tmp/new.txt
diff /tmp/dev.txt /tmp/new.txt          # 必须为空；两侧行数必须相等且每段行数 > 0（坑 61b 教训二）
```

漂移检查 `pnpm exec prisma migrate diff --from-config-datasource --to-schema=prisma/schema --script`
**只剩 5 条 trgm `DROP INDEX` 是正常的**（坑 61 已知误报）；多出任何 DDL 都说明 schema 与库不一致。

### 七、红线（做了就错）

1. **不改已应用的迁移**（基线同样适用）：改内容 `status` 照样绿、`deploy` 报 "No pending migrations"——改动
   **静默不生效**（历史实测：往已应用迁移里加一句 `ALTER TABLE ... ADD COLUMN`，列没建出来）。
   `migrate dev` 才会发现（"...was modified after it was applied"）并**要求 reset 删库**。
   要改就新加一个迁移。
2. **不改已应用迁移的目录名**（账本按名字记账，见第一节）。
3. **不把 `DROP INDEX` 放进迁移**（trgm 误报，直接废全文检索）。
4. **不在一个迁移里挂多个 .sql**（只跑 `migration.sql`），**不建子目录做分类**
   （`migrations/sale/xxx` 会被当成一个叫 `sale` 的迁移）——只能平铺 + 命名带域名（坑 61c）。
5. **迁移不包事务**：文件里一条语句失败，前面已执行的不回滚，会留半成品库。
   长迁移拆小、每条语句自身可重入；失败恢复用
   `pnpm exec prisma migrate resolve --rolled-back <迁移名>` 再 deploy，并手工清掉半成品对象。
6. **squash 历史迁移时基线不能裸信 `migrate diff --from-empty`**（2026-11-23 实测，坑 61b/199）：
   diff 会静默丢 11 个 CHECK、4 个部分索引的 `WHERE` 子句（**生成照样成功、语义错**：root 索引变全量
   即禁止跨父级同名）、2 个 `lower()` 表达式索引与 pg_trgm 扩展 / 双角色 ACL（trgm GIN 反而能生成，
   但带非法 `ASC` 后缀）。正确姿势：diff 生成主体 → 从现库 `pg_catalog` 反查补齐
   （`pg_get_constraintdef` / `pg_indexes.indexdef`；注意反查输出**往返不稳定**，CHECK 抄原始写法，坑 199）
   → 空库 deploy + 全对象快照 diff 为空双验收。`pg_dump --schema-only --no-owner --no-privileges`
   对完整重放库导出仍是对照备选。旧迁移在 git 历史里可 `git show` 取回。

### 八、手写 SQL 的登记与标记

判定「手写 vs 生成」只有一条标准：**Prisma schema 能表达 → 生成；表达不了 → 手写**
（表达式索引、部分索引、CHECK、`pg_trgm`、双角色 ACL、数据回填 DML）。

- **已应用的迁移（含基线）不回改** → 存量手写对象全部登记在 `docs/conventions/database.md`（canonical），
  按基线文件 / 增量迁移分节、带行号锚点，可直接查看；那份清单是唯一真源，别处不再复制数字。
- **新迁移** → 使用 `migrate dev --create-only` 生成后，对 schema 表达不了的语句在上方加一行
  `-- [#手写 <kind>] <一句话理由>`（kind 见登记册），并在同一次改动里往登记册补一行；
  纯生成语句不加标记（且人工审查时删掉 4 条 trgm 误报 `DROP INDEX`，见第二节）。
- **校验**：`pnpm gate:full` 里的 `probe:schema`（`server/scripts/schema-drift-probe.ts`）直查 `pg_catalog` 真库，
  断言库中所有表达式 / 部分 / trgm 索引 + CHECK + 扩展与登记册「机器可读清单」**双向相等**，并校验
  ACL / 只增表不变量，防止登记册本身漂掉。`#手写` 行内标记只作人工审查锚点、不进自动对账
  （已应用迁移不可回改、标记不含对象名）；检查器与被检查对象不能是两份手写（见 `docs/archive/pitfalls.md` 坑 93）。

---

## B. 手写 SQL 登记册（原 handwritten-sql.md）


> **唯一真源（canonical）**：本仓全部迁移里「手写、非 Prisma 生成」的 SQL 对象都登记在这里。
> 判定标准只有一条：**Prisma schema 能表达 → 生成；表达不了 → 手写**。
>
> 维护规则：新增此类对象时必须（1）在新迁移的语句上方加 `-- [#手写 <kind>] <一句话理由>`（人工审查锚点），
> （2）在本文件对应迁移小节加一行、并同步下方「机器可读清单」；`pnpm gate:full` 里的 `probe:schema` 会直查真库核对清单。
> **注意：`#手写` 行内标记不参与自动对账**（已应用迁移不可回改、标记不含对象名），只有「机器可读清单 ↔ 真库」进自动校验。
>
> 已应用的迁移**不回改**（改内容会破 checksum，见六·1，且改动静默不生效）；
> 所以存量对象只在这里登记，用「基线文件:行号」锚点直达查看。

### 为什么需要这份登记册

Prisma schema 是声明式目标态，只表达它能建模的东西。本仓有一批对象只存在于迁移的 raw SQL 里
（表达式索引 / 部分索引 / CHECK / `pg_trgm` 扩展 / 双角色 ACL / 数据回填）。它们的特点是：
**`deploy` 成功 ≠ 对象还在**——一旦丢失，`deploy` 照样绿，只是大小写唯一、全文检索、金额非负、
只增表不可篡改这些保证**静默失效**。squash 基线时这类对象是 diff 盲区（红线 6），全靠本登记册 + 快照验收兜住。

历史上这些数字曾散落多处且漂过（旧文档写「6 个 lower() 唯一」，实际现行只剩 2 个）。
所以：**数量以本文件为准，不要再往别处复制数字。**

### 怎么重新核对（判定方法）

```bash
cd server
# 从库反推 schema：脚本里每一条 DROP 对应的对象 = 库里有、schema 没有 = 手写对象
pnpm exec prisma migrate diff --from-config-datasource --to-schema=prisma/schema --script
```

预期只剩 5 条 trgm `DROP INDEX`（坑 61 已知误报）。外加**根本不在 diff 里**的对象要人工核对：
18 个 CHECK（diff 全丢）、4 个部分索引的 `WHERE`（diff 丢子句）、2 个 `lower()` 索引、
`pg_trgm` 扩展、双角色 + ACL。

`<kind>` 取值：`extension` / `role` / `expr-index` / `partial-index` / `trgm` / `check` / `acl` / `backfill` / `rename`。

---

### 0_init_1_bootstrap — 地基（整段手写，沿前次基线原文）

| 行号 | 对象 | kind | 为什么手写 | 丢了会怎样 |
|---|---|---|---|---|
| 16-25 | `DO $$` 幂等块：`CREATE ROLE butler_migrate` / `butler_app` | role | 角色不是 schema 模型 | 属主转移与 GRANT 全引用不到角色，迁移链崩、应用连不上或权限全无 |
| 31 | `CREATE EXTENSION IF NOT EXISTS pg_trgm` | extension | Prisma 不管理扩展 | `gin_trgm_ops` 建不出来，全文/模糊检索退化成全表扫 |

### 0_init_3_system — 用户 / 日志 / 单号计数器

| 行号 | 对象 | kind | 为什么手写 | 丢了会怎样 |
|---|---|---|---|---|
| 41 | `users_username_lower_key` UNIQUE(lower(username)) | expr-index | Prisma 无函数索引语法 | 用户名大小写变体可并存；登录按 lower 比对后同一个账号出现两条候选，`findFirst` 结果不确定 |

### 0_init_4_product — 品牌 / 单位 / 分类 / 商品

分类名的唯一域是「同一父级」（parent_id IS NULL 为一级），拆成两个部分唯一索引；
归一口径 `nameNorm = normalizeForDup(name)`（NFC / 剥不可见 / 全角折半 / 去空白 / 小写），
与品牌 / 单位 / 客户一致（仅商品三列合一进 `dup_key`）。

| 行号 | 对象 | kind | 为什么手写 | 丢了会怎样 |
|---|---|---|---|---|
| 94 | `brands_search_text_trgm_idx` GIN(search_text gin_trgm_ops)（基线建名 `brands_search_token_trgm_idx`，20261126000002 改名） | trgm | 同上 | 品牌列表与下拉关键字检索退化为全表扫，万级行后明显变慢 |
| 102 | `categories_name_parent_norm_key` UNIQUE(name_norm, parent_id) WHERE parent_id IS NOT NULL | partial-index | Prisma 无部分索引语法 | 同一父级下归一后重名的分类可并存（移动/改名漏检时静默产生重复） |
| 104 | `categories_name_root_norm_key` UNIQUE(name_norm) WHERE parent_id IS NULL | partial-index | 无部分索引 | 一级分类归一后重名可并存 |
| 106 | `categories_parent_sort_uidx` UNIQUE(parent_id, sort_order) WHERE parent_id IS NOT NULL | partial-index | 无部分索引 | 同一父级下 sort_order 可重复（建档/移动并发时同级并列，只能靠 id 兜底排序） |
| 108 | `categories_root_sort_uidx` UNIQUE(sort_order) WHERE parent_id IS NULL | partial-index | 无部分索引 | 一级分类 sort_order 可重复 |
| 112 | `products_code_lower_key` UNIQUE(lower(code)) | expr-index | Prisma 无函数索引语法 | 同一编码大小写变体可各自建档（`PROBE-CASE-1` / `probe-case-1` 并存），检索两条外观相同、对账分不清 |
| 122 | `products_search_text_trgm_idx` GIN(search_text gin_trgm_ops) | trgm | 无 GIN / opclass | 商品搜索失去索引，千级 LIKE 全表扫 |

### 0_init_6_sale — 销售 / 退货

| 行号 | 对象 | kind | 为什么手写 | 丢了会怎样 |
|---|---|---|---|---|
| 100 | `sales_order_items_search_text_trgm_idx` GIN(search_text gin_trgm_ops) | trgm | Prisma 无 GIN / opclass 语法 | 销售明细模糊搜索退化全表扫 |
| 110 | `sale_return_items_search_text_trgm_idx` GIN(search_text gin_trgm_ops) | trgm | 同上 | 退货明细模糊搜索退化全表扫 |
| 113 | `sales_orders_amounts_non_negative` CHECK(total_amount/tax_total/discount_amount >= 0) | check | Prisma 无 CHECK | 销售单金额负数 |
| 115 | `sales_order_items_amounts_non_negative` CHECK(final_unit_price/line_amount/tax_amount >= 0) | check | 同上 | 销售明细金额负数 |
| 117 | `sales_order_items_qty_positive` CHECK(qty > 0) | check | 同上 | 销售数量 0 或负 |
| 119 | `sales_order_items_rates_in_range` CHECK(tax_rate、discount_rate ∈ [0,100]) | check | 同上 | 税率/折扣率越界 |
| 121 | `sale_return_orders_amount_non_negative` CHECK(return_amount >= 0) | check | 同上 | 退货单总额负数 |
| 123 | `sale_return_items_amounts_non_negative` CHECK(final_unit_price/line_amount/tax_amount >= 0) | check | 同上 | 退货明细金额负数 |
| 125 | `sale_return_items_qty_positive` CHECK(qty > 0) | check | 同上 | 退货数量 0 或负 |
| 127 | `sale_return_items_rates_in_range` CHECK(tax_rate、discount_rate ∈ [0,100]) | check | 同上 | 税率/折扣率越界 |

### 0_init_7_inventory — 库存

| 行号 | 对象 | kind | 为什么手写 | 丢了会怎样 |
|---|---|---|---|---|
| 29-31 | `inventory_records_biz_type_check` CHECK(biz_type IN init/purchase_in/sale_out/sale_return/adjust/reverse_sale/reverse_purchase/reverse_return；20261203000001 移除已退役 stocktake) | check | Prisma schema 无 CHECK 语法 | 库存流水 biz_type 可写入任意脏值，报表按类型分组漏算、单号跳转分派失败 |

### 0_init_8_grants — 属主与权限（整段手写，沿前次基线原文适配）

| 行号 | 对象 | kind | 为什么手写 | 丢了会怎样 |
|---|---|---|---|---|
| 14-17 | `ALTER TABLE ... OWNER TO butler_migrate`（operation_logs / inventory_records / order_no_counters / product_code_counters） | acl | 属主/ACL 不是 schema 模型 | 属主留在 superuser，ACL 形同虚设，只增表可被改删 |
| 19-30 | `REVOKE` / `GRANT`（PUBLIC 撤权 + butler_app 只增表仅 SELECT/INSERT，且在 GRANT ALL 之后重新收紧） | acl | 同上 | 语句顺序错 → 只增表被放开 UPDATE/DELETE；顺序不可换（坑 79） |
| 32-36 | 序列 `USAGE/SELECT` 与 butler_migrate 全量授权 | acl | 同上 | 应用 INSERT 取不到序列 → 建单直接 500 |
| 38-41 | `ALTER DEFAULT PRIVILEGES`（未来新表/序列默认给 butler_app） | acl | 同上 | 下个迁移新建的表 butler_app 读不到 |

> 已随域下线清出登记册的对象（git 历史可考）：fund 域 2 个 CHECK 与 `payments`/`opening_debts`（2026-11-08）、
> `brands/units/customers/categories` 的 lower 家族与 exact 部分索引（被 name_norm 系取代，2026-11-11）、
> `idempotency_keys` 的补授权段（表已删，2026-11-21）、stocktake 的 draft 互斥索引（2026-11-08）、
> `brands_name_trgm_idx`（品牌检索改纯 search_token 单路，name ILIKE 分支退役，`20261125000001_product_drop_brand_name_trgm`）。

---

### 20261126000002_search_column_rename — 检索词袋列统一（brands/customers 改名）

检索词袋列全仓统一名 `search_text`（原 brands/customers 叫 `search_token`）；同笔 `DROP DEFAULT`，
派生列不再有 DB 兜底空串，漏写方由 Prisma create 类型检查拦截（语义源在写入器）。

| 行号 | 对象 | kind | 为什么手写 | 丢了会怎样 |
|---|---|---|---|---|
| 4-5 | `ALTER TABLE brands/customers RENAME COLUMN search_token TO search_text` | rename | Prisma diff 对改名只会生成 DROP+ADD（词袋数据全丢） | 列名与 schema 永久漂移，diff 恒报漂移；照生成物跑会清空两列检索数据 |
| 6 | `ALTER INDEX brands_search_token_trgm_idx RENAME TO brands_search_text_trgm_idx` | rename | 索引名被登记册与 probe:brand-search 断言引用 | 名字三方不一致，探针红 |
| 8-9 | `ALTER TABLE brands/customers ALTER COLUMN search_text DROP DEFAULT` | rename | 同笔去 DB 兜底（表设计口径：default 仅兜底不承载语义） | 漏写 search_text 的写入方静默落 `''`、该行检索悄悄失效 |

### 20261201000001_product_amounts_stock_range_check — 商品金额/库存阈值兜底

商品域是「金额/数量非负 + min<=max」唯一没有 CHECK 的域（销售/退货/流水都已有）：此前只有契约层
（`moneyInputSchema` / `nonNegativeQuantityInputSchema` / `isStockRangeReversed`）把守，而金额内核
`exactMoney` / `exactQuantity` 的界值检查用 `abs`（允许负值）——绕过契约的写入（运维脚本 / 未来批量端点）可落负价或 min>max。
同一迁移带存量校验 `DO $$` 哨兵：违反时按行数报错并整笔回滚，不抛裸 23514。

| 行号 | 对象 | kind | 为什么手写 | 丢了会怎样 |
|---|---|---|---|---|
| 30-33 | `products_amounts_non_negative` CHECK(sale_price >= 0 且 purchase_price IS NULL 或 >= 0) | check | Prisma schema 无 CHECK 语法 | 负售价/负进货价可落库，进入开单软警示与价格史比较，金额口径从源头失真 |
| 35-42 | `products_stock_range_valid` CHECK(min_stock/max_stock 各自 NULL 或 >= 0，且任一为 NULL 或 min<=max) | check | 同上 | 负阈值或下限大于上限可落库，库存预警（补货线/压货线）判断静默失效 |

### 20261202000001_sale_add_item_product_unique — 明细级同单同商品唯一兜底

「同单同商品一行」此前只活在应用层 `assertNoDuplicateProducts`（现 `sale-guard.ts`），DB 无兜底——
未来任何绕过 `finalizeSaleLines` 的写入路径（导入/批量/新端点）会静默落重复行，冲正重出时金额与库存翻倍。
部分唯一索引（`WHERE product_id IS NOT NULL`）给自定义行留多行空间，与铁律「防重复提交 = DB 唯一键 + CAS」对齐；
撞键经 `guardDb` 的 `uniqueByField` 翻成 `SALE_ITEM_PRODUCT_DUPLICATED`（文案与应用层同句，见 `sale-guard.ts`）。

| 行号 | 对象 | kind | 为什么手写 | 丢了会怎样 |
|---|---|---|---|---|
| 3-5 | `sales_order_items_order_product_key` UNIQUE(sales_order_id, product_id) WHERE product_id IS NOT NULL | partial-index | Prisma 无部分索引语法 | 应用层判重被绕过时静默产生重复明细行，冲正重出后金额与库存翻倍 |
| 8-10 | `sale_return_items_return_product_key` UNIQUE(return_order_id, product_id) WHERE product_id IS NOT NULL | partial-index | 同上 | 退货明细同上 |

### 20261203000001_sale_inventory_invariants_check — 销售价格区间 / 散客现结 / 流水非零兜底

补齐销售/退货与库存域剩余 5 处单行物理不变量，并同步清理 `inventory_records_biz_type_check` 已退役的 `stocktake` 枚举值（与 `inventoryBizTypeSchema` 8 值单源对齐）；迁移头部含存量 `DO $$` 哨兵。

| 行号 | 对象 | kind | 为什么手写 | 丢了会怎样 |
|---|---|---|---|---|
| 44-46 | `sales_order_items_price_bounds` CHECK(pre_discount_unit_price >= 0 且 final_unit_price <= pre_discount_unit_price) | check | Prisma schema 无 CHECK 语法 | 绕过契约/服务的写入可落负折前价或折后高于折前价，破坏价格三段口径 |
| 48-50 | `sale_return_items_price_bounds` CHECK(pre_discount_unit_price >= 0 且 final_unit_price <= pre_discount_unit_price) | check | 同上 | 退货明细同上 |
| 52-54 | `sales_orders_scatter_cash_only` CHECK(customer_id IS NOT NULL OR settlement = 'cash') | check | 同上 | 散客单据可被写入赊账，产生无主应收账款 |
| 56-58 | `sale_return_orders_scatter_cash_only` CHECK(customer_id IS NOT NULL OR settlement = 'cash') | check | 同上 | 散客退货单可被写入赊账，产生无主冲减账款 |
| 60-62 | `inventory_records_change_qty_nonzero` CHECK(change_qty <> 0) | check | 同上 | 只增不改的流水表可被写入零变动垃圾行 |

### 20261203000002_product_identity_history_check — 商品身份非空 / 价格史金额兜底

补 20261201000001 清扫商品域时的两处遗漏：价格史 `from_price`/`to_price`（该笔只补了 products 本表，历史表漏网——
绕过契约的写入可落负价历史并在价格史页原样展示）与 `products.name`/`code` 空串（NOT NULL 挡不住 `''`——
空编码占住 code 唯一索引坑，空名称不可检索不可辨识）。`aliases`/`spec`/`remark` 空串不设防：写入器归一 null、
展示无害，防 CHECK 面膨胀。迁移头部含存量 `DO $$` 哨兵。

| 行号 | 对象 | kind | 为什么手写 | 丢了会怎样 |
|---|---|---|---|---|
| 29-31 | `product_price_history_amounts_non_negative` CHECK(from_price/to_price 各自 NULL 或 >= 0) | check | Prisma schema 无 CHECK 语法 | 负价格史可落库并在价格史页原样展示，改价审计口径失真 |
| 34-36 | `products_identity_non_empty` CHECK(name/code <> '') | check | 同上 | 空编码商品占住 code 唯一索引坑，空名称不可检索、列表/单据显示空白身份 |

### 附：不算手写（容易误判，别标记）

以下都是 Prisma schema 能表达、由 `migrate` / diff 生成的普通 DDL：

- 所有 `CREATE TABLE` / 列 / 默认值 / `CREATE SEQUENCE`
- 所有枚举 `CREATE TYPE`（枚举在 schema 里，属生成；只是集中建在 `0_init_2_enums` 以保排序）
- 普通 btree 索引与普通唯一索引：`brands_name_key`（`@unique` 生成，与 `brands_name_norm_key` 并存是 name_norm 语义所需）、`users_username_key`、各 `*_id_idx` 等（`products_code_key` 已于 2026-12-04 退役——lower 唯一索引覆盖精确唯一语义，双索引纯冗余）
- 全部外键 `ADD CONSTRAINT ... FOREIGN KEY`

---

### 机器可读清单（`pnpm probe:schema` 的唯一数据源，canonical）

下面这段标记块是探针的数据源。**新增 / 删除任何手写对象，必须同步改这里**；
上面的人读表供人看，两边的名字由探针交叉核对（只加清单不写表 → 探针红）。
每行 `<kind> <name>`，`kind ∈ { index, check, extension, role, append_only }`。

<!-- handwritten-manifest:start
index brands_search_text_trgm_idx
index categories_name_parent_norm_key
index categories_name_root_norm_key
index categories_parent_sort_uidx
index categories_root_sort_uidx
index customers_search_text_trgm_idx
index products_search_text_trgm_idx
index products_code_lower_key
index users_username_lower_key
index sale_return_items_search_text_trgm_idx
index sales_order_items_search_text_trgm_idx
index sale_return_items_return_product_key
index sales_order_items_order_product_key
check inventory_records_biz_type_check
check inventory_records_change_qty_nonzero
check product_price_history_amounts_non_negative
check products_amounts_non_negative
check products_identity_non_empty
check products_stock_range_valid
check sale_return_items_amounts_non_negative
check sale_return_items_price_bounds
check sale_return_items_qty_positive
check sale_return_items_rates_in_range
check sale_return_orders_amount_non_negative
check sale_return_orders_scatter_cash_only
check sales_order_items_amounts_non_negative
check sales_order_items_price_bounds
check sales_order_items_qty_positive
check sales_order_items_rates_in_range
check sales_orders_amounts_non_negative
check sales_orders_scatter_cash_only
extension pg_trgm
role butler_migrate
role butler_app
append_only inventory_records
append_only operation_logs
handwritten-manifest:end -->

### 阶段二（已实现）：`pnpm probe:schema`

为什么**不**用 `prisma migrate diff` 当判据：实测它只报 4 条 trgm `DROP INDEX`，对
`lower()` / 部分唯一、11 条 CHECK、双角色 ACL **完全看不见**（它们不在 schema 建模范围内，diff 直接忽略；
部分索引更阴险——`WHERE` 子句被静默丢弃但生成成功，坑 61b），靠 diff 只能看见 trgm 一类 → 假绿。
所以探针改为**直查 `pg_catalog` 真库**，并挂进 `pnpm gate:full`：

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
检查器与被检查对象不能是两份手写（`docs/archive/pitfalls.md:850` 的教训）。
