-- 单号计数器（2026-10-21 加固：单号生成从「MAX(no)+1 + 唯一索引重试」改为「计数器原子取号」）。
--
-- 为什么要换：原实现并发下多个事务读到同一个 MAX 算出同一个号，靠唯一索引撞了重试。
-- 实测 50 并发：成功 46/50、耗时 1344ms、**重试 247 次**（单号冲突属预期失败）。
-- 换计数器后：50/50、55ms、零重试——因为它不需要"撞了再试"，而是原子地领一个号。
--
-- 取号语句（应用侧 nextOrderNo）：
--   INSERT INTO order_no_counters (scope, day, seq) VALUES ($1, $2::date, 1)
--   ON CONFLICT (scope, day) DO UPDATE SET seq = order_no_counters.seq + 1
--   RETURNING seq;
-- 单条语句原子完成「有则 +1、无则建 1」，不依赖重试。
--
-- **允许跳号**：取号在业务事务之外（autocommit）执行，业务回滚已领的号不退回。
-- 这是刻意的取舍——若把取号放进业务事务，行锁会持有到 commit，同一天的所有开单会被
-- 串行化（实测 20 并发、每笔 30ms 业务：事务内 851ms vs 事务外 44ms，差近 20 倍）。
-- 单号只是给人看的标识，不承载连续性语义（银行流水亦不连续）。

CREATE TABLE "order_no_counters" (
    "scope" VARCHAR(10) NOT NULL,
    "day" DATE NOT NULL,
    "seq" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "order_no_counters_pkey" PRIMARY KEY ("scope", "day")
);

-- 播种：按存量数据的「前缀 + 日期」取最大序号，避免新计数器从 1 开始与历史单号撞车。
-- 单号格式固定为 `前缀 + yyyyMMdd + '-' + 4 位`（见 order-no.ts），
-- 故前缀 = 前 2 字符、日期 = 第 3~10 字符、序号 = '-' 之后的部分。
INSERT INTO "order_no_counters" ("scope", "day", "seq")
SELECT
  left(order_no, 2)                                    AS scope,
  to_date(substring(order_no from 3 for 8), 'YYYYMMDD') AS day,
  max(substring(order_no from 12)::int)                AS seq
FROM sales_orders
WHERE order_no ~ '^[A-Z]{2}[0-9]{8}-[0-9]{4}$'
GROUP BY 1, 2
ON CONFLICT ("scope", "day") DO UPDATE
  SET seq = GREATEST("order_no_counters".seq, EXCLUDED.seq);

INSERT INTO "order_no_counters" ("scope", "day", "seq")
SELECT left(return_no, 2), to_date(substring(return_no from 3 for 8), 'YYYYMMDD'), max(substring(return_no from 12)::int)
FROM sale_return_orders
WHERE return_no ~ '^[A-Z]{2}[0-9]{8}-[0-9]{4}$'
GROUP BY 1, 2
ON CONFLICT ("scope", "day") DO UPDATE
  SET seq = GREATEST("order_no_counters".seq, EXCLUDED.seq);

INSERT INTO "order_no_counters" ("scope", "day", "seq")
SELECT left(order_no, 2), to_date(substring(order_no from 3 for 8), 'YYYYMMDD'), max(substring(order_no from 12)::int)
FROM purchase_orders
WHERE order_no ~ '^[A-Z]{2}[0-9]{8}-[0-9]{4}$'
GROUP BY 1, 2
ON CONFLICT ("scope", "day") DO UPDATE
  SET seq = GREATEST("order_no_counters".seq, EXCLUDED.seq);

INSERT INTO "order_no_counters" ("scope", "day", "seq")
SELECT left(payment_no, 2), to_date(substring(payment_no from 3 for 8), 'YYYYMMDD'), max(substring(payment_no from 12)::int)
FROM payments
WHERE payment_no ~ '^[A-Z]{2}[0-9]{8}-[0-9]{4}$'
GROUP BY 1, 2
ON CONFLICT ("scope", "day") DO UPDATE
  SET seq = GREATEST("order_no_counters".seq, EXCLUDED.seq);

INSERT INTO "order_no_counters" ("scope", "day", "seq")
SELECT left(debt_no, 2), to_date(substring(debt_no from 3 for 8), 'YYYYMMDD'), max(substring(debt_no from 12)::int)
FROM opening_debts
WHERE debt_no ~ '^[A-Z]{2}[0-9]{8}-[0-9]{4}$'
GROUP BY 1, 2
ON CONFLICT ("scope", "day") DO UPDATE
  SET seq = GREATEST("order_no_counters".seq, EXCLUDED.seq);

INSERT INTO "order_no_counters" ("scope", "day", "seq")
SELECT left(stocktake_no, 2), to_date(substring(stocktake_no from 3 for 8), 'YYYYMMDD'), max(substring(stocktake_no from 12)::int)
FROM stocktakings
WHERE stocktake_no ~ '^[A-Z]{2}[0-9]{8}-[0-9]{4}$'
GROUP BY 1, 2
ON CONFLICT ("scope", "day") DO UPDATE
  SET seq = GREATEST("order_no_counters".seq, EXCLUDED.seq);

-- 属主与授权（与 20261021080000 的约定一致）
ALTER TABLE "order_no_counters" OWNER TO butler_migrate;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "order_no_counters" TO butler_app;
