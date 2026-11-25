# 迁移目录

二次 squash 基线（2026-11-23，70 个历史迁移 → 8 个域文件）。生成方式：`migrate diff --from-empty` 主体
+ 从现库 `pg_catalog` 反查补齐 diff 静默丢失的手写对象（9 CHECK / 4 部分索引 WHERE / 2 lower 索引 / GIN ASC 修正），
bootstrap 与 grants 沿用前次基线原文（grants 已剔死表行、补 `product_code_counters` 属主转移）。
**执行顺序 = 目录名字典序**，序号 `0_init_<N>_` 显式承载执行序（域名不参与排序——`0_init_customer` 曾因字典序
排到 `0_init_enums` 之前炸 42704，坑 199）。

```
0_init_1_bootstrap   pg_trgm 扩展 + butler_app / butler_migrate 双角色（幂等，原样沿用）
0_init_2_enums       10 个 PostgreSQL enum（必须先于全部建表）
0_init_3_system      users / operation_logs / order_no_counters + users_username_lower_key
0_init_4_product     brands / units / categories / products / product_price_history / product_code_counters
                     + trgm 3 + 部分唯一 4（含 WHERE）+ products_code_lower_key
0_init_5_customer    customers
0_init_6_sale        sales_orders / sales_order_items / sale_return_orders / sale_return_items + 8 CHECK
0_init_7_inventory   inventories / inventory_records + biz_type CHECK
0_init_8_grants      属主转移 + GRANT/REVOKE + DEFAULT PRIVILEGES（必须在全部建表之后）
```

## 顺序不能乱的三条

1. **enums 必须排在所有建表之前**：枚举有跨域引用（`sale` 域用了 `SettlementType`），后建报 `42704`。
2. **system 必须早于其它业务域**：`users` 被所有域的外键指向。
3. **grants 必须在全部建表之后**：属主转移要引用角色和表。

## 基线用 `0_` 前缀的收益

任何未来 `migrate dev --create-only` 生成的目录名（当天日期开头）字典序**永远大于** `0_init_*`——
「生成物排到基线之前 → 已有库 deploy 假绿、空库才炸」的坑 61d 失败形态已结构性消灭。
改名只剩语义标注作用（见下）。

## 改表怎么做

**完整规范在 `docs/conventions/database.md`**（执行序 / 身份选择 / 模板 / 验收 / 六条红线）；
这里只留最易踩的一条：

```bash
cd server && pnpm exec prisma migrate dev --create-only --name add_xxx_field
# ★ 改名（语义标注，不再有时序救命作用）：20261123141252_add_xxx_field → 20261123000001_<域名>_<动作>
#   序号 6 位当日从 000001 起、同日递增
# ★ 审查：删掉头部的 4 条 trgm DROP INDEX（Prisma 把手工建的 GIN 索引当漂移）
pnpm exec prisma migrate deploy
```

生成物只有那 4 条 `DROP INDEX` 而无真实变更 = 这次不需要迁移，删掉整个目录，别留空迁移。

## 验收判据

"能 deploy 成功"不算通过。schema 表达不了的对象（9 个 CHECK、10 个手写索引、pg_trgm、双角色 ACL）
逐项清单见 `docs/conventions/database.md`（canonical，机器可读清单由 `pnpm probe:schema` 对账），
丢掉它们 deploy 照样成功，只是全文检索、大小写唯一、归一唯一、金额非负兜底**静默失效**。

三条验收（缺一不可）：`migrate status` 绿 → **全新空库** `migrate deploy` 全绿 → 全对象快照 diff 为空：

```bash
docker exec -i butler-postgres psql -U butler -d butler -q -t -A -f - < scripts/db-snapshot.sql > /tmp/dev.txt
docker exec -i butler-postgres psql -U butler -d <空库> -q -t -A -f - < scripts/db-snapshot.sql > /tmp/new.txt
diff /tmp/dev.txt /tmp/new.txt   # 必须为空；两侧行数必须相等且每段行数 > 0
```

★ `diff` 为空之前先确认每段行数 > 0——两侧同时报错、同时输出 0 行也会 diff 出 0（坑 61b 教训二）。
