# 迁移目录

下面是 squash 基线的 12 个初始迁移（后续增量迁移接在序号 13 往后，命名与验收规则完全相同）。
**执行顺序 = 目录名字典序**，改名字会改变执行序。

```
000001_bootstrap    pg_trgm 扩展 + butler_app / butler_migrate 双角色（幂等）
000002_enums        14 个 PostgreSQL enum
000003_system       roles / users / operation_logs / order_no_counters / idempotency_keys / login_attempts / error_aggregates
000004_product      brands / units / categories / products / product_price_history
000005_customer     customers
000006_purchase     purchase_orders / purchase_items
000007_sale         sales_orders / sales_order_items / sale_return_orders / sale_return_items / sale_holds
000008_inventory    inventories / inventory_records / stocktakings / stocktaking_items
000009_fund         payments / opening_debts
000010_grants       属主转移 + GRANT/REVOKE + DEFAULT PRIVILEGES（必须在全部建表之后）
000011_backfill     单号计数器播种 / biz_id 回填 / 日志 module 纠正 / 建库自检（空库为 no-op）
000012_normalize_name_whitespace  名称内部连续空白折叠为单空格（brands/units/customers/categories 数据回填，空库为 no-op）
```

> 注：`idempotency_keys`、`error_aggregates`、`payments`/`opening_debts` 已分别随幂等子系统 / 可观测性栈 / 资金往来下线，由 `20261108000034_drop_idempotency_keys`、`20261108000033_drop_error_aggregates`、`20261108000035_drop_fund_tables` 删除（该表 2026-11-08 重建过 idempotency-lite 版，又由 `20261121000069_drop_idempotency_keys` 再次删除）；`login_attempts` 已随登录限流下线，由 `20261114000058_drop_login_attempts` 删除；本行仅记录 squash 基线当时建的表。

前缀统一为 `20261028` + 6 位序号：日期取 squash 当天，序号承载拓扑顺序。

## 为什么不能按子目录分类

Prisma 的迁移目录**不能嵌套**：`migrations/sale/xxx/` 会被识别成"一个名叫 sale 的迁移"。
单个迁移目录也**只执行 `migration.sql` 一个文件**——往同一目录里再放 `02_xxx.sql` 会被静默忽略。
所以"按域分类"只能靠平铺多个迁移目录 + 命名前缀带域名，这也是本目录的样子（坑 61c）。

## 顺序不能乱的三条

1. **enums 必须排在所有建表之前**：枚举有跨域引用（`sale` 域的 `sales_orders` / `sale_return_orders`
   用了 `fund` 域的 `SettlementType`），按"使用它的表"归入业务域会让后建的域报 `42704 type does not exist`。
2. **system 必须早于其它业务域**：`users` 被所有域的外键指向。
3. **grants / backfill 必须在全部建表之后**：属主转移要引用角色，回填要引用表。

## 改表怎么做

**完整规范在 `docs/conventions/database.md`**（执行序 / 身份选择 / 模板 / 验收 / 六条红线）；
这里只留最易踩的一条：

```bash
cd server && pnpm exec prisma migrate dev --create-only --name add_xxx_field
# ★ 改名：生成的是「当天日期+时刻」，字典序会排到 11 个初始迁移之前 → 必须改成
#   mv prisma/migrations/20261027141252_add_xxx_field prisma/migrations/20261028000013_add_xxx_field
# ★ 审查：删掉头部的 5 条 trgm DROP INDEX（Prisma 把手工建的 GIN 索引当漂移）
pnpm exec prisma migrate deploy
```

生成物只有那 5 条 `DROP INDEX` 而无真实变更 = 这次不需要迁移，删掉整个目录，别留空迁移。
命名 `202610280000<序号>_<域名>_<动作>`，让人一眼看出归属与顺序。

## 验收判据

"能 deploy 成功"不算通过。本仓有 24 个 schema 表达不了的对象（14 个 CHECK、10 个手写索引含
4 个 `lower()` 大小写唯一 / 2 个分类部分唯一 / 3 个 `gin_trgm_ops` / 1 个 `stocktakings_one_draft`
盘点 draft 互斥，外加 pg_trgm 与双角色 ACL），逐项行号见 `docs/conventions/database.md`（canonical），
丢掉它们 deploy 照样成功，只是全文检索、大小写唯一、金额非负兜底、盘点单 draft 互斥**静默失效**。

三条验收（缺一不可）：`migrate status` 绿 → **全新空库** `migrate deploy` 全绿
（唯一能暴露"新迁移排序在初始迁移之前"的路径）→ 全对象快照 diff 为空：

```bash
docker exec -i butler-postgres psql -U butler -d butler -q -t -A -f - < scripts/db-snapshot.sql > /tmp/dev.txt
docker exec -i butler-postgres psql -U butler -d <空库> -q -t -A -f - < scripts/db-snapshot.sql > /tmp/new.txt
diff /tmp/dev.txt /tmp/new.txt   # 必须为空；两侧行数必须相等且每段行数 > 0
```

★ `diff` 为空之前先确认每段行数 > 0——两侧同时报错、同时输出 0 行也会 diff 出 0（坑 61b 教训二）。
