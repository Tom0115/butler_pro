-- 商品金额/库存阈值的数据库兜底（schema 表达不了 CHECK；登记册见 docs/conventions/database.md）。
--
-- 三条不变量此前只有契约层把守（moneyInputSchema / nonNegativeQuantityInputSchema /
-- isStockRangeReversed），而金额内核 exactMoney / exactQuantity 的入参检查允许负值
-- （界值用 abs 比较）——绕过契约的写入（运维脚本、未来批量端点、数仓同步）可落负价或 min>max。
-- 销售/退货/流水域已有同类 CHECK，商品域是唯一缺口。
--
-- 存量校验：违反时给出可执行报错，而不是让 ADD CONSTRAINT 抛裸 23514。
DO $$
DECLARE
  bad_amounts bigint;
  bad_range bigint;
BEGIN
  SELECT count(*) INTO bad_amounts
    FROM products
   WHERE sale_price < 0
      OR (purchase_price IS NOT NULL AND purchase_price < 0);
  SELECT count(*) INTO bad_range
    FROM products
   WHERE (min_stock IS NOT NULL AND min_stock < 0)
      OR (max_stock IS NOT NULL AND max_stock < 0)
      OR (min_stock IS NOT NULL AND max_stock IS NOT NULL AND min_stock > max_stock);
  IF bad_amounts > 0 OR bad_range > 0 THEN
    RAISE EXCEPTION
      'products 存量数据违反金额/阈值不变量（金额负数 % 行、阈值负数或 min>max % 行）；请先订正数据再跑本迁移',
      bad_amounts, bad_range;
  END IF;
END $$;

-- [#手写 check] Prisma schema 无 CHECK 语法
ALTER TABLE "public"."products"
  ADD CONSTRAINT "products_amounts_non_negative"
  CHECK ("sale_price" >= 0 AND ("purchase_price" IS NULL OR "purchase_price" >= 0));

-- [#手写 check] Prisma schema 无 CHECK 语法
ALTER TABLE "public"."products"
  ADD CONSTRAINT "products_stock_range_valid"
  CHECK (
    ("min_stock" IS NULL OR "min_stock" >= 0)
    AND ("max_stock" IS NULL OR "max_stock" >= 0)
    AND ("min_stock" IS NULL OR "max_stock" IS NULL OR "min_stock" <= "max_stock")
  );
