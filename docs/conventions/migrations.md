# 迁移规范（Prisma / PostgreSQL）

> **写任何迁移之前先读本文件**。命令、模板、验收判据、红线都在这里（canonical）。
> 踩坑全史见 `docs/pitfalls.md` 坑 61 / 61b / 61c / 61d；迁移目录自身的清单见
> `server/prisma/migrations/README.md`。
> 本仓是单人开发 + 单一 dev 库（无生产库、不换操作设备），所以迁移史可以 squash；
> 但 schema 表达不了的对象（14 个 CHECK、10 个手写索引、pg_trgm、双角色 ACL）必须保全，
> 逐项清单见 `docs/conventions/handwritten-sql.md`（canonical）。

## 一、一条铁律：执行序 = 目录名字典序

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

## 二、标准动作（加字段 / 加表 / 改约束）

```bash
cd server

# 1) 只导出 SQL，不执行
pnpm exec prisma migrate dev --create-only --name add_xxx_field

# 2) ★ 重命名：把「当天日期+时刻」换成 202610280000<序号>
mv prisma/migrations/20261027141252_add_xxx_field \
   prisma/migrations/20261028000012_add_xxx_field

# 3) ★ 人工审查 SQL，删掉恒有的 3 条 trgm DROP INDEX（坑 61）

# 4) 应用
pnpm exec prisma migrate deploy

# 5) 三条验收（第五节）
```

**生成物里恒有的噪音**：每次 `--create-only` 的前三条都是这 3 个 `DROP INDEX`——

```
products_search_text_trgm_idx / sale_return_items_search_text_trgm_idx / sales_order_items_search_text_trgm_idx
```

它们是 schema 外手工建的 trgm GIN 索引，Prisma 当漂移处理。**必须删**，删了才算审查过。
若无真实 schema 变更，生成物**只有这 3 条**（191 字节）→ 说明这次不需要迁移，删掉整个目录，不要留空迁移。

## 三、新对象用哪个身份建（决定应用能不能读到）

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

## 四、数据迁移与枚举加值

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

## 五、验收判据（"deploy 成功"不算通过）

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
**只剩 3 条 trgm `DROP INDEX` 是正常的**（坑 61 已知误报）；多出任何 DDL 都说明 schema 与库不一致。

## 六、红线（做了就错）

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

## 七、手写 SQL 的登记与标记

判定「手写 vs 生成」只有一条标准：**Prisma schema 能表达 → 生成；表达不了 → 手写**
（表达式索引、部分索引、CHECK、`pg_trgm`、双角色 ACL、数据回填 DML）。

- **旧迁移**（已应用、不能回改）→ 全部登记在 `docs/conventions/handwritten-sql.md`（canonical），
  按迁移分节、带行号锚点，可直接查看；那份清单是唯一真源，别处不再复制数字。
- **新迁移** → 使用 `migrate dev --create-only` 生成后，对 schema 表达不了的语句在上方加一行
  `-- [#手写 <kind>] <一句话理由>`（kind 见登记册），并在同一次改动里往登记册补一行；
  纯生成语句不加标记（且人工审查时删掉 3 条 trgm 误报 `DROP INDEX`，见第二节）。
- **校验**：`pnpm gate:full` 里的 `probe:schema`（`server/scripts/schema-drift-probe.ts`）直查 `pg_catalog` 真库，
  断言库中所有表达式 / 部分 / trgm 索引 + CHECK + 扩展与登记册「机器可读清单」**双向相等**，并校验
  ACL / 只增表不变量，防止登记册本身漂掉。`#手写` 行内标记只作人工审查锚点、不进自动对账
  （旧迁移不可回改、标记不含对象名）；检查器与被检查对象不能是两份手写（见 `docs/pitfalls.md` 坑 93）。
