-- ===========================================================================
-- 数据回填与建库自检（必须在全部建表之后）
-- ===========================================================================
--
-- 全新空库上这一迁移整体是 no-op：它回填的都是"演进过程中才会产生的旧行"。
-- 保留幂等体是为了覆盖「先有数据、后补迁移」的场景（例如从旧备份恢复后重跑）。
--
-- 取号计数器必须按存量单号播种，否则新计数器从 1 开始会与历史单号撞车。
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- 四、数据回填（全新空库上均为 no-op；保留是为了覆盖"先有数据后有迁移"的场景）
-- ---------------------------------------------------------------------------

-- 4.1 单号计数器播种：按存量「前缀 + 日期」取最大序号，避免新计数器从 1 开始与历史单号撞车。
--     取号语句（应用侧 nextOrderNo，见服务层）：
--       INSERT INTO order_no_counters (scope, day, seq) VALUES ($1, $2::date, 1)
--       ON CONFLICT (scope, day) DO UPDATE SET seq = order_no_counters.seq + 1
--       RETURNING seq;
--     取号在业务事务之外（autocommit），允许跳号 —— 放进事务会把同一天开单串行化近 20 倍。
INSERT INTO "order_no_counters" ("scope", "day", "seq")
SELECT left(order_no, 2), to_date(substring(order_no from 3 for 8), 'YYYYMMDD'), max(substring(order_no from 12)::int)
FROM sales_orders WHERE order_no ~ '^[A-Z]{2}[0-9]{8}-[0-9]{4}$'
GROUP BY 1, 2
ON CONFLICT ("scope", "day") DO UPDATE SET seq = GREATEST("order_no_counters".seq, EXCLUDED.seq);

INSERT INTO "order_no_counters" ("scope", "day", "seq")
SELECT left(return_no, 2), to_date(substring(return_no from 3 for 8), 'YYYYMMDD'), max(substring(return_no from 12)::int)
FROM sale_return_orders WHERE return_no ~ '^[A-Z]{2}[0-9]{8}-[0-9]{4}$'
GROUP BY 1, 2
ON CONFLICT ("scope", "day") DO UPDATE SET seq = GREATEST("order_no_counters".seq, EXCLUDED.seq);

INSERT INTO "order_no_counters" ("scope", "day", "seq")
SELECT left(order_no, 2), to_date(substring(order_no from 3 for 8), 'YYYYMMDD'), max(substring(order_no from 12)::int)
FROM purchase_orders WHERE order_no ~ '^[A-Z]{2}[0-9]{8}-[0-9]{4}$'
GROUP BY 1, 2
ON CONFLICT ("scope", "day") DO UPDATE SET seq = GREATEST("order_no_counters".seq, EXCLUDED.seq);

INSERT INTO "order_no_counters" ("scope", "day", "seq")
SELECT left(payment_no, 2), to_date(substring(payment_no from 3 for 8), 'YYYYMMDD'), max(substring(payment_no from 12)::int)
FROM payments WHERE payment_no ~ '^[A-Z]{2}[0-9]{8}-[0-9]{4}$'
GROUP BY 1, 2
ON CONFLICT ("scope", "day") DO UPDATE SET seq = GREATEST("order_no_counters".seq, EXCLUDED.seq);

INSERT INTO "order_no_counters" ("scope", "day", "seq")
SELECT left(debt_no, 2), to_date(substring(debt_no from 3 for 8), 'YYYYMMDD'), max(substring(debt_no from 12)::int)
FROM opening_debts WHERE debt_no ~ '^[A-Z]{2}[0-9]{8}-[0-9]{4}$'
GROUP BY 1, 2
ON CONFLICT ("scope", "day") DO UPDATE SET seq = GREATEST("order_no_counters".seq, EXCLUDED.seq);

INSERT INTO "order_no_counters" ("scope", "day", "seq")
SELECT left(stocktake_no, 2), to_date(substring(stocktake_no from 3 for 8), 'YYYYMMDD'), max(substring(stocktake_no from 12)::int)
FROM stocktakings WHERE stocktake_no ~ '^[A-Z]{2}[0-9]{8}-[0-9]{4}$'
GROUP BY 1, 2
ON CONFLICT ("scope", "day") DO UPDATE SET seq = GREATEST("order_no_counters".seq, EXCLUDED.seq);

-- 4.2 库存流水多态引用回填（biz_id 的语义见 inventory 服务）；
--     两条 UPDATE 都带谓词故幂等，空库上影响 0 行。
UPDATE inventory_records r
SET biz_id = i.stocktake_id
FROM stocktaking_items i
WHERE r.biz_type = 'stocktake'
  AND r.biz_id = i.id
  AND NOT EXISTS (SELECT 1 FROM stocktakings s WHERE s.id = r.biz_id);

UPDATE inventory_records SET biz_type = 'reverse_sale'
WHERE biz_type = 'reverse' AND (remark LIKE '%销售单%' OR remark = '单据修改冲正重出');
UPDATE inventory_records SET biz_type = 'reverse_purchase'
WHERE biz_type = 'reverse' AND remark LIKE '%进货单%';
UPDATE inventory_records SET biz_type = 'reverse_return'
WHERE biz_type = 'reverse' AND remark LIKE '%退货%';

-- 4.3 业务日志 module 取值归一（历史 partner → customer，见坑 126）
UPDATE operation_logs SET module = 'customer' WHERE module = 'partner';

-- 4.4 建库自检：只打印，不阻断（真正的验收判据是"空库 deploy 后与 dev 库对象 diff 为空"）
DO $$
DECLARE
  n_tables int;
  n_check int;
  n_partial int;
  n_trgm int;
BEGIN
  SELECT count(*) INTO n_tables FROM information_schema.tables
   WHERE table_schema = 'public' AND table_type = 'BASE TABLE';
  SELECT count(*) INTO n_check FROM pg_constraint c
   JOIN pg_namespace ns ON ns.oid = c.connamespace
   WHERE ns.nspname = 'public' AND c.contype = 'c';
  SELECT count(*) INTO n_partial FROM pg_index i
   JOIN pg_class t ON t.oid = i.indrelid
   JOIN pg_namespace ns ON ns.oid = t.relnamespace
   WHERE ns.nspname = 'public' AND i.indexprs IS NOT NULL;
  -- trgm 索引是 opclass 差异（不是表达式索引），必须看 indexdef
  SELECT count(*) INTO n_trgm FROM pg_indexes
   WHERE schemaname = 'public' AND indexdef LIKE '%gin_trgm_ops%';
  RAISE NOTICE '建库自检：表=% CHECK=% 表达式索引=% trgm 索引=%', n_tables, n_check, n_partial, n_trgm;
END $$;
