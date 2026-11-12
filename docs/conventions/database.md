# 数据库迁移与手写 SQL（canonical）

> 本文件合并原 migrations.md 与 handwritten-sql.md；改动表结构前必读。

## A. 迁移规范（原 migrations.md）


> **写任何迁移之前先读本文件**。命令、模板、验收判据、红线都在这里（canonical）。
> 踩坑全史见 `docs/archive/pitfalls.md` 坑 61 / 61b / 61c / 61d；迁移目录自身的清单见
> `server/prisma/migrations/README.md`。
> 本仓是单人开发 + 单一 dev 库（无生产库、不换操作设备），所以迁移史可以 squash；
> 但 schema 表达不了的对象（14 个 CHECK、10 个手写索引、pg_trgm、双角色 ACL）必须保全，
> 逐项清单见 `docs/conventions/database.md`（canonical）。

### 一、一条铁律：执行序 = 目录名字典序

Prisma 按 `prisma/migrations/` 下**目录名字典序**执行，`_prisma_migrations.migration_name` 同序。
现有 11 个初始迁移前缀统一是 `20261028`（squash 当天）+ 6 位序号。

`migrate dev` 生成的是「**当前日期** + 当前时刻」（例 `20261027141351_add_xxx`），比 `20261028` 小，
于是**默认排到 11 个初始迁移之前**。后果分两个方向，只有一个方向会报警：

| 场景 | 表现 |
|---|---|
| 对已有 11 个迁移的库 `deploy` | 成功（表都在、语句能跑）——**假绿** |
| 对全新空库 `deploy` | 失败 `42704`（例 `type "public.ProductStatus" does not exist`）——只在新建库时暴露 |

所以**每次生成后立刻重命名**：`20261028000012_<域名>_<动作>`（序号接在 11 之后，域名居中，动作简短英文）。
重命名必须在**首次 deploy 之前**——账本按名字记账，已应用的迁移改名后 `status` 会报
"The last common migration is: 20261028000004_product" + "...not found locally"。

### 二、标准动作（加字段 / 加表 / 改约束）

```bash
cd server

# 1) 只导出 SQL，不执行
pnpm exec prisma migrate dev --create-only --name add_xxx_field

# 2) ★ 重命名：把「当天日期+时刻」换成 202610280000<序号>
mv prisma/migrations/20261027141252_add_xxx_field \
   prisma/migrations/20261028000012_add_xxx_field

# 3) ★ 人工审查 SQL，删掉恒有的 5 条 trgm DROP INDEX（坑 61）

# 4) 应用
pnpm exec prisma migrate deploy

# 5) 三条验收（第五节）
```

**生成物里恒有的噪音**：每次 `--create-only` 的头部都是这 5 条 `DROP INDEX`——

```
brands_name_trgm_idx / brands_search_token_trgm_idx / products_search_text_trgm_idx / sale_return_items_search_text_trgm_idx / sales_order_items_search_text_trgm_idx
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
| `SET ROLE butler_migrate` 下 `ALTER TYPE ... ADD VALUE` | `ERROR: must be owner of type "ProductStatus"`（14 个 enum 属主都是 butler） |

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

### 四、数据迁移与枚举加值

- **数据迁移必须幂等**：带 `WHERE` 谓词或 `ON CONFLICT ... DO UPDATE`，空库上 no-op。
  先例 `20261028000011_backfill`（单号计数器播种 / biz_id 回填 / 日志 module 纠正 / 建库自检）。
- **SQL 算不出来的回填要拆成三步，并让第二步的失败自解释**：归一化（剥不可见/全角折半角/拼音）只有 JS 实现，
  用 SQL 近似回填会让派生列与运行时口径分叉、约束静默失效。形态是：
  ① 迁移只 `ADD COLUMN`（可空）→ ② 应用侧脚本回填（幂等、只填 NULL 行）→ ③ 迁移收紧 `SET NOT NULL` + 建唯一索引。
  **升级已有库时 `migrate deploy` 会在 ③ 失败**（存量行还没填），所以 ③ 里要放一段 `DO $$ ... RAISE EXCEPTION` 的哨兵，
  把话说明白（「请先跑 db:backfill:xxx」），否则运维只看到一句 `null value in column`。
  先例：`20261102000027_product_dup_key_add` + `db:backfill:product-dup-key` + `20261102000028_product_dup_key_unique`（坑 149）。
- **枚举加值不要显式 `BEGIN; ... COMMIT;`**：新值在同一事务里不可用，
  `CREATE TABLE ... DEFAULT '新值'` 报 `ERROR: unsafe use of new value "x" of enum type "..."`，
  `HINT: New enum values must be committed before they can be used.`
  不写 BEGIN 时 Prisma 不包事务，同文件里紧接着使用**可以成功**（实测）；更稳的做法是
  **加值单独一个迁移**，用值的 DDL 放后一个。
- **角色权限数组不进迁移**：`roles.permissions` 自 2026-11-02 起恒空（无权限码），seed 只写 `[]`；
  历史库里若残留旧权限码不影响行为（没有消费方），不要为它写纠正性迁移。

- **`20261028000012_normalize_name_whitespace` 的归一表达式是 `text-field.ts` 的落库副本，必须与其 `normalizeNameText`（2026-11-01 起该口径就是 `toSingleLine`，名字已合并）同口径**：该迁移用 `translate` + `regexp_replace` 折叠名称空白，表达式在同一文件里出现 4 张表 × 3 处（预检 A、预检 B、UPDATE），改一处等于改全部。
  - ⚠️ **已知漂移（2026-10-28 审查）**：该迁移按**修正前**的语义落库——直接删除制表/换行（chr 9/10/11/12/13）与 ZWJ/ZWNJ（chr 8204/8205）；而 `text-field.ts` 现已改为**制表/换行转空格、保留 ZWJ/ZWNJ**。已应用迁移不可回改（第六节红线 1），故存量名字仍是"删除"口径，与新建/比对（"转空格/保留"）分叉——由下一行 `20261028000013` 按新口径重跑修正。
  - **已由 `20261028000013_renormalize_name_whitespace` 按新表达式对存量重跑**（预检空名/重名同 12，`expr` 单一真源）。注意它只能对「现存值」重跑，**无法还原旧迁移已删掉的制表/换行/ZWJ/ZWNJ**（被误并的名字需人工订正，见该迁移头注释不可逆说明）。任何未来的名称归一 SQL 都必须逐字对齐当时的 `normalizeNameText`，否则"输入侧存什么"与"比对侧比什么"再次分叉（视觉同名、判重对不上）。

### 五、验收判据（"deploy 成功"不算通过）

三条都要绿：

```bash
cd server

# a) 账本一致
pnpm exec prisma migrate status        # 期望 "Database schema is up to date!"、N migrations found

# b) 全新空库能从头建成 —— 唯一能暴露"新迁移排序在初始迁移之前"的路径
docker exec butler-postgres psql -U butler -d postgres -c 'CREATE DATABASE vfy;'
DATABASE_URL='postgresql://butler:<pwd>@localhost:5432/vfy?schema=public' \
  pnpm exec prisma migrate deploy

# c) 全对象快照与 dev 库逐项一致 —— 兜住 24 个 schema 表达不了的对象
docker exec -i butler-postgres psql -U butler -d butler -q -t -A -f - < ../scripts/db-snapshot.sql > /tmp/dev.txt
docker exec -i butler-postgres psql -U butler -d vfy    -q -t -A -f - < ../scripts/db-snapshot.sql > /tmp/new.txt
diff /tmp/dev.txt /tmp/new.txt          # 必须为空；两侧行数必须相等且每段行数 > 0（坑 61b 教训二）
```

漂移检查 `pnpm exec prisma migrate diff --from-config-datasource --to-schema=prisma/schema --script`
**只剩 5 条 trgm `DROP INDEX` 是正常的**（坑 61 已知误报）；多出任何 DDL 都说明 schema 与库不一致。

### 六、红线（做了就错）

1. **不改已应用的迁移**：改内容 `status` 照样绿、`deploy` 报 "No pending migrations"——改动
   **静默不生效**（实测：往 `20261028000005_customer` 里加一句 `ALTER TABLE ... ADD COLUMN`，
   列没建出来）。`migrate dev` 才会发现（"...was modified after it was applied"）并**要求 reset 删库**。
   要改就新加一个迁移。
2. **不改已应用迁移的目录名**（账本按名字记账，见第一节）。
3. **不把 `DROP INDEX` 放进迁移**（trgm 误报，直接废全文检索）。
4. **不在一个迁移里挂多个 .sql**（只跑 `migration.sql`），**不建子目录做分类**
   （`migrations/sale/xxx` 会被当成一个叫 `sale` 的迁移）——只能平铺 + 命名带域名（坑 61c）。
5. **迁移不包事务**：文件里一条语句失败，前面已执行的不回滚，会留半成品库。
   长迁移拆小、每条语句自身可重入；失败恢复用
   `pnpm exec prisma migrate resolve --rolled-back <迁移名>` 再 deploy，并手工清掉半成品对象。
6. **squash 历史迁移时 baseline 只能用 `pg_dump --schema-only --no-owner --no-privileges`**
   （对完整重放库导出），`prisma migrate diff` 会静默丢掉 24 个对象（坑 61b）。
   旧迁移在 git 历史里可 `git show` 取回。

### 七、手写 SQL 的登记与标记

判定「手写 vs 生成」只有一条标准：**Prisma schema 能表达 → 生成；表达不了 → 手写**
（表达式索引、部分索引、CHECK、`pg_trgm`、双角色 ACL、数据回填 DML）。

- **旧迁移**（已应用、不能回改）→ 全部登记在 `docs/conventions/database.md`（canonical），
  按迁移分节、带行号锚点，可直接查看；那份清单是唯一真源，别处不再复制数字。
- **新迁移** → 使用 `migrate dev --create-only` 生成后，对 schema 表达不了的语句在上方加一行
  `-- [#手写 <kind>] <一句话理由>`（kind 见登记册），并在同一次改动里往登记册补一行；
  纯生成语句不加标记（且人工审查时删掉 5 条 trgm 误报 `DROP INDEX`，见第二节）。
- **校验**：`pnpm gate:full` 里的 `probe:schema`（`server/scripts/schema-drift-probe.ts`）直查 `pg_catalog` 真库，
  断言库中所有表达式 / 部分 / trgm 索引 + CHECK + 扩展与登记册「机器可读清单」**双向相等**，并校验
  ACL / 只增表不变量，防止登记册本身漂掉。`#手写` 行内标记只作人工审查锚点、不进自动对账
  （旧迁移不可回改、标记不含对象名）；检查器与被检查对象不能是两份手写（见 `docs/archive/pitfalls.md` 坑 93）。

---

## B. 手写 SQL 登记册（原 handwritten-sql.md）


> **唯一真源（canonical）**：本仓全部迁移里「手写、非 Prisma 生成」的 SQL 对象都登记在这里。
> 判定标准只有一条：**Prisma schema 能表达 → 生成；表达不了 → 手写**。
>
> 维护规则：新增此类对象时必须（1）在新迁移的语句上方加 `-- [#手写 <kind>] <一句话理由>`（人工审查锚点），
> （2）在本文件对应迁移小节加一行、并同步下方「机器可读清单」；`pnpm gate:full` 里的 `probe:schema` 会直查真库核对清单。
> **注意：`#手写` 行内标记不参与自动对账**（旧迁移不可回改、标记不含对象名），只有「机器可读清单 ↔ 真库」进自动校验。
>
> 已应用的旧迁移**不回改**（改内容会破 checksum，见 `database.md` 六·1，且改动静默不生效）；
> 所以旧对象只在这里登记，用行号锚点直达查看。

### 为什么需要这份登记册

Prisma schema 是声明式目标态，只表达它能建模的东西。本仓有一批对象只存在于迁移的 raw SQL 里
（表达式索引 / 部分索引 / CHECK / `pg_trgm` 扩展 / 双角色 ACL / 数据回填）。它们的特点是：
**`deploy` 成功 ≠ 对象还在**——一旦丢失，`deploy` 照样绿，只是大小写唯一、全文检索、金额非负、
只增表不可篡改这些保证**静默失效**。

历史上这些数字散落在多处文档里，而且已经漂了（实测）：
- 多处写「6 个 `lower()` 大小写唯一」，实际只有 **4 条**（brands / units / categories 父级 / 根级）；
- `20261028000004_product/migration.sql:9` 头注释写「CHECK 5 个」，该文件实际 **0 条**（现存 CHECK 分布在 purchase / sale / inventory；原 fund 的 2 条已随 `20261108000035_drop_fund_tables` 删除）。

所以：**数量以本文件为准，不要再往别处复制数字。**

### 怎么重新核对（判定方法）

```bash
cd server
# 从库反推 schema：脚本里每一条 DROP 对应的对象 = 库里有、schema 没有 = 手写对象
pnpm exec prisma migrate diff --from-config-datasource --to-schema=prisma/schema --script
```

预期只剩 5 条 trgm `DROP INDEX`（坑 61 已知误报）。外加三类**根本不在 diff 里**的对象要人工补：
`pg_trgm` 扩展、双角色 + ACL、数据回填 DML。

`<kind>` 取值：`extension` / `role` / `expr-index` / `partial-index` / `trgm` / `check` / `acl` / `backfill`。

---

### 000001_bootstrap — 地基

| 行号 | 对象 | kind | 为什么手写 | 丢了会怎样 |
|---|---|---|---|---|
| 16-25 | `DO $$` 幂等块：`CREATE ROLE butler_migrate` / `butler_app` | role | 角色不是 schema 模型 | 属主转移与 GRANT 全引用不到角色，迁移链崩、应用连不上或权限全无 |
| 31 | `CREATE EXTENSION IF NOT EXISTS pg_trgm` | extension | Prisma 不管理扩展 | `gin_trgm_ops` 建不出来，全文/模糊检索退化成全表扫 |

### 000004_product — 品牌 / 单位 / 分类 / 商品

| 行号 | 对象 | kind | 为什么手写 | 丢了会怎样 |
|---|---|---|---|---|
| 257 | `brands_name_lower_key` UNIQUE(lower(name)) | expr-index | Prisma 无函数索引语法 | ~~品牌名大小写变体可重复建档~~ 已被 20261111000045/46 的 `brands_name_norm_key`（name_norm btree）取代，本索引已 DROP |
| 263 | `categories_name_parent_key` UNIQUE(name, parent_id) WHERE parent_id IS NOT NULL | partial-index | Prisma 无部分索引语法 | ~~同一父级下分类可重名~~ 已被 20261111000047/48 的 `categories_name_parent_norm_key` 取代，本索引已 DROP |
| 269 | `categories_name_parent_lower_key` UNIQUE(lower(name), parent_id) WHERE parent_id IS NOT NULL | expr-index | 函数 + 部分索引 | ~~同一父级下分类大小写变体可重名~~ 已被 `categories_name_parent_norm_key` 取代，本索引已 DROP |
| 275 | `categories_name_root_key` UNIQUE(name) WHERE parent_id IS NULL | partial-index | 无部分索引 | ~~一级分类可重名~~ 已被 20261111000047/48 的 `categories_name_root_norm_key` 取代，本索引已 DROP |
| 281 | `categories_name_root_lower_key` UNIQUE(lower(name)) WHERE parent_id IS NULL | expr-index | 函数 + 部分索引 | ~~一级分类大小写变体可重名~~ 已被 `categories_name_root_norm_key` 取代，本索引已 DROP |
| 323 | `products_search_text_trgm_idx` GIN(search_text gin_trgm_ops) | trgm | Prisma 无 GIN / opclass 语法 | 商品搜索失去索引，千级 LIKE 全表扫 |
| 341 | `units_name_lower_key` UNIQUE(lower(name)) | expr-index | 无函数索引语法 | ~~单位名大小写变体可重复（kg / KG 并存）~~ 已被 20261111000045/46 的 `units_name_norm_key` 取代，本索引已 DROP |

> 手写索引的完整清单以文末「机器可读清单」为 canonical；此外的 `brands_name_key`、`products_code_key`、各类 btree 索引都是 schema 能表达的，**算生成**。

### 20261111000047/48_category_name_norm — 分类名归一唯一（A 方案，与品牌/单位/客户对齐）

分类名同样按 `nameNorm = normalizeForDup(name)` 归一（全角折半 / 去内部空白 / 剥不可见 / 小写），与品牌/单位/客户一致。分类的唯一域是「同一父级」——parent_id IS NULL 为一级、否则为同级，故拆成两个部分唯一索引（Prisma 无部分索引语法）。`name_norm` 列由 M1 加为可空、`db:backfill:name-norm` 回填后由 M2 收紧 NOT NULL。旧的 exact/lower 四个部分索引已被这两个取代并 DROP。

| 行号 | 对象 | kind | 为什么手写 | 丢了会怎样 |
|---|---|---|---|---|
| 12 | `categories_name_parent_norm_key` UNIQUE(name_norm, parent_id) WHERE parent_id IS NOT NULL | partial-index | Prisma 无部分索引语法 | 同一父级下归一后重名的分类可并存（移动/改名漏检时静默产生重复） |
| 13 | `categories_parent_sort_uidx` UNIQUE(parent_id, sort_order) WHERE parent_id IS NOT NULL | partial-index | Prisma 无部分索引语法 | 同一父级下 sort_order 可重复（建档/移动并发时同级并列，只能靠 id 兜底排序） |
| 14 | `categories_name_root_norm_key` UNIQUE(name_norm) WHERE parent_id IS NULL | partial-index | 无部分索引 | 一级分类归一后重名可并存 |
| 15 | `categories_root_sort_uidx` UNIQUE(sort_order) WHERE parent_id IS NULL | partial-index | 无部分索引 | 一级分类 sort_order 可重复 |

### 20261105000031_brand_search_token_trgm — 品牌检索索引

| 行号 | 对象 | kind | 为什么手写 | 丢了会怎样 |
|---|---|---|---|---|
| 6 | `brands_search_token_trgm_idx` GIN(search_token gin_trgm_ops) | trgm | Prisma 无 GIN / opclass 语法 | 品牌列表与下拉关键字检索退化为全表扫，万级行后明显变慢 |

### 20261105000032_brand_name_trgm — 品牌名兜底分支索引

| 行号 | 对象 | kind | 为什么手写 | 丢了会怎样 |
|---|---|---|---|---|
| 6 | `brands_name_trgm_idx` GIN(name gin_trgm_ops) | trgm | Prisma 无 GIN / opclass 语法 | `search_token OR name` 的 OR 缺一条索引分支 → 整条查询退化成 Seq Scan / pkey + Filter，token 索引也白建 |

### 000006_purchase — 采购

| 行号 | 对象 | kind | 为什么手写 | 丢了会怎样 |
|---|---|---|---|---|
| 29 | `purchase_items_amounts_non_negative` CHECK(unit_price >= 0 AND amount >= 0) | check | Prisma 无 CHECK | 采购明细金额负数可落库，报表/对账出负值 |
| 30 | `purchase_items_qty_positive` CHECK(qty > 0) | check | 同上 | 0 或负数量入库 |
| 69 | `purchase_orders_amount_non_negative` CHECK(total_amount >= 0) | check | 同上 | 采购单总额负数 |

### 000007_sale — 销售 / 退货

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

### 000008_inventory — 库存

| 行号 | 对象 | kind | 为什么手写 | 丢了会怎样 |
|---|---|---|---|---|
### 000009_fund — 资金 / 往来（已删除）

> 2026-11-08：`payments` / `opening_debts` 两表及其 CHECK（`opening_debts_amount_positive`、`payments_write_off_non_negative`）已随资金往来下线删除——迁移 `20261108000035_drop_fund_tables` DROP TABLE + DROP TYPE。原 000009_fund 迁移文件仅作历史，现行库无该域对象。

### 000010_grants — 属主与权限（整段手写）

| 行号 | 对象 | kind | 为什么手写 | 丢了会怎样 |
|---|---|---|---|---|
| 23-28 | `ALTER TABLE ... OWNER TO butler_migrate`（只增表与系统表属主转移） | acl | 属主/ACL 不是 schema 模型 | 属主留在 superuser，ACL 形同虚设，只增表可被改删 |
| 31-45 | `REVOKE` / `GRANT`（PUBLIC 撤权 + butler_app 只增表仅 SELECT/INSERT，且在 GRANT ALL 之后重新收紧） | acl | 同上 | 语句顺序错 → 只增表被放开 UPDATE/DELETE；顺序不可换（坑 79） |
| 48-53 | 序列 `USAGE/SELECT` 与 butler_migrate 全量授权 | acl | 同上 | 应用 INSERT 取不到序列 → 建单直接 500 |
| 56-59 | `ALTER DEFAULT PRIVILEGES`（未来新表/序列默认给 butler_app） | acl | 同上 | 下个迁移新建的表 butler_app 读不到 |

### 000011_backfill — 数据回填与建库自检（整段手写 DML）

| 行号 | 对象 | kind | 为什么手写 | 丢了会怎样 |
|---|---|---|---|---|
| 21-56 | 4.1 单号计数器播种（6 条 `INSERT ... ON CONFLICT DO UPDATE`，按存量单号取最大序号） | backfill | 数据动作，schema 不表达 | 新计数器从 1 起与历史单号撞号；取号重复 |
| 59-71 | 4.2 `inventory_records` 多态引用回填（`biz_type` 拆叶子值 / `biz_id` 回填） | backfill | 同上 | 历史流水 biz_type 串档（进货冲正显示成销售单等） |
| 74 | 4.3 `operation_logs.module` 归一（`partner` → `customer`） | backfill | 同上 | 旧 module 值按新码搜不到 |
| 77-97 | 4.4 建库自检 `DO $$`（只打印各对象计数，不阻断） | backfill | 诊断脚本 | 无阻断；只是少了建库时的对象数量自查 |

### 20261028000012_normalize_name_whitespace — 名称内部空白归一（整段手写 DML）

| 行号 | 对象 | kind | 为什么手写 | 丢了会怎样 |
|---|---|---|---|---|
| 20-91 | 预检 `DO $$`（归一为空 / 归一后重名则 RAISE 中止）+ `UPDATE brands/units/customers/categories` 的 name 归一 | backfill | 数据回填，schema 不表达 | 存量含内部多空白的名称仍不被唯一索引视为等价（「正        泰」vs「正 泰」），写入口虽已归一但旧行仍可分裂重档 |

### 20261028000013_renormalize_name_whitespace — 名称归一二次回填（整段手写 DML）

| 行号 | 对象 | kind | 为什么手写 | 丢了会怎样 |
|---|---|---|---|---|
| 25-61 | 预检 `DO $$`（归一为空 / 归一后重名则 RAISE）+ 按【当前】`normalizeNameText`（今 `toSingleLine`）口径重跑 brands/units/customers/categories 的 name（`expr` 变量单一真源，预检 A/B 与 UPDATE 共用） | backfill | 数据回填，schema 不表达 | 存量名称停在旧口径（制表/换行被删、ZWJ/ZWNJ 被删），与新建/比对分叉；残留 C0/C1 控制符的名字仍可能二次分裂 |

### 20261028000016_inventory_biz_type_check — 库存流水业务类型受控枚举

| 行号 | 对象 | kind | 为什么手写 | 丢了会怎样 |
|---|---|---|---|---|
| 3-5 | `inventory_records_biz_type_check` CHECK(biz_type ∈ init/purchase_in/sale_out/sale_return/adjust/reverse_sale/reverse_purchase/reverse_return) | check | Prisma schema 无 CHECK 语法 | 库存流水 biz_type 可被写入任意脏值（拼写不一致），报表按类型分组漏算、单号跳转分派失败 |

### 20261028000022_product_code_lower_key — 商品编码大小写唯一

| 行号 | 对象 | kind | 为什么手写 | 丢了会怎样 |
|---|---|---|---|---|
| 8 | `products_code_lower_key` UNIQUE(lower(code)) | expr-index | Prisma 无函数索引语法 | 同一编码的大小写变体可各自建档（`PROBE-CASE-1` / `probe-case-1` 并存），检索里两条外观完全相同、对账时分不清是哪一条 |

### 20261028000024_name_lower_keys — 客户名 / 角色名 / 用户名大小写唯一

| 行号 | 对象 | kind | 为什么手写 | 丢了会怎样 |
|---|---|---|---|---|
| 10 | `customers_name_lower_key` UNIQUE(lower(name)) | expr-index | Prisma 无函数索引语法 | `ABC公司` 与 `abc公司` 可并存，赊账按 `customer_id` 聚合把同一客户拆成两份，对账看着凭空少钱 |
| 11 | `roles_name_lower_key` UNIQUE(lower(name)) | expr-index | 同上 | 角色名大小写变体可并存（`Admin` / `admin`），权限分配挂到不同角色 |
| 12 | `users_username_lower_key` UNIQUE(lower(username)) | expr-index | 同上 | 用户名大小写变体可并存；登录按 lower 比对后同一个账号出现两条候选，`findFirst` 结果不确定 |

### 20261111000049_idempotency_keys_grants — 补齐幂等键表的应用角色授权

| 行号 | 对象 | kind | 为什么手写 | 丢了会怎样 |
|---|---|---|---|---|
| 3-4 | `GRANT SELECT/INSERT/UPDATE/DELETE ON idempotency_keys` + `GRANT USAGE/SELECT ON idempotency_keys_id_seq TO butler_app` | acl | 该表由后加的迁移用超级用户直接 CREATE、ACL 空（未 `SET ROLE butler_migrate`，坑 61d） | 应用以 `butler_app` 连接时读写幂等键 permission denied → 幂等端点（含销售/采购建单）生产环境 500 |

---

### 附：不算手写（容易误判，别标记）

以下都是 Prisma schema 能表达、由 `migrate` / `pg_dump` 生成的普通 DDL：

- 所有 `CREATE TABLE` / 列 / 默认值 / `CREATE SEQUENCE`
- 所有枚举 `CREATE TYPE`（枚举在 schema 里，属生成；只是集中建在 000002 以保排序）
- 普通 btree 索引与普通唯一索引：`brands_name_key`（`@unique` 生成，即上一轮说的冗余索引）、`products_code_key`、`roles_name_key`、`users_username_key`、各 `*_id_idx` 等
- 全部外键 `ADD CONSTRAINT ... FOREIGN KEY`
- `error_aggregates` 表已删除（`20261108000033_drop_error_aggregates`，随可观测性下线清理；schema 已无对应 model，无需登记）

---

### 机器可读清单（`pnpm probe:schema` 的唯一数据源，canonical）

下面这段标记块是探针的数据源。**新增 / 删除任何手写对象，必须同步改这里**；
上面的人读表供人看，两边的名字由探针交叉核对（只加清单不写表 → 探针红）。
每行 `<kind> <name>`，`kind ∈ { index, check, extension, role, append_only }`。

<!-- handwritten-manifest:start
index brands_search_token_trgm_idx
index brands_name_trgm_idx
index categories_name_parent_norm_key
index categories_name_root_norm_key
index categories_parent_sort_uidx
index categories_root_sort_uidx
index products_search_text_trgm_idx
index products_code_lower_key
index roles_name_lower_key
index users_username_lower_key
index sale_return_items_search_text_trgm_idx
index sales_order_items_search_text_trgm_idx
check inventory_records_biz_type_check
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
extension pg_trgm
role butler_migrate
role butler_app
append_only inventory_records
append_only operation_logs
handwritten-manifest:end -->

### 阶段二（已实现）：`pnpm probe:schema`

为什么**不**用 `prisma migrate diff` 当判据：实测它只报 5 条 trgm `DROP INDEX`，对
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
检查器与被检查对象不能是两份手写（`docs/archive/pitfalls.md:850` 的教训）。

---
