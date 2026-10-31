-- 商品编码取号器（2026-10-31）：与 order_no_counters 同范式的单行计数器表。
--
-- 背景：自动编码此前是「现有纯数字编码最大值 + 1」，只看现存行。商品是硬删，
-- 删掉最大号再建档会再次发出同一个号，而历史单据行的 product_code 快照仍指
-- 向被删的旧商品 —— 同一编码在两处指两个商品。计数器水位只增不退，删商品
-- 不还号，问题从根上消失（代价是允许跳号，编码本就不承载连续性语义）。
--
-- 新建对象借 butler_migrate 身份：属主归它，ALTER DEFAULT PRIVILEGES 自动给
-- butler_app 四项 DML（无需写 GRANT；超级用户名下建的表 ACL 为空，应用读不到）。
SET ROLE butler_migrate;

CREATE TABLE "product_code_counters" (
    "scope" VARCHAR(32) NOT NULL,
    "seq" BIGINT NOT NULL,

    CONSTRAINT "product_code_counters_pkey" PRIMARY KEY ("scope")
);

RESET ROLE;

-- 水位回填（幂等）：取现存 1~18 位纯数字编码的最大值（空表为 1000，首个自动号即 P1001）。
-- 18 位上限与 product-code.ts 一致：`code::bigint` 对 19 位以上抛 22003。
-- ON CONFLICT DO UPDATE + GREATEST：重复执行不会把水位调低，已领的号不会重发。
INSERT INTO "product_code_counters" ("scope", "seq")
SELECT 'product', COALESCE(MAX("code"::bigint), 1000)
  FROM "products"
 WHERE "code" ~ '^[0-9]{1,18}$'
ON CONFLICT ("scope") DO UPDATE
  SET "seq" = GREATEST("product_code_counters"."seq", EXCLUDED."seq");
