-- 商品域 L3 兜底补强：价格史金额非负 + 商品身份非空（登记册见 docs/conventions/database.md）。
--
-- 价格史 from_price/to_price 是 20261201000001 清扫商品域时的漏网（该笔只补了 products 本表）：
-- 绕过契约的写入（运维脚本/数仓）可落负价历史，价格史页原样展示，改价审计口径失真。
-- products.name/code 是 NOT NULL 但空串可入：空编码占住 code 唯一索引坑、空名称不可检索不可辨识。
-- aliases/spec/remark 空串不设防（写入器归一 null，展示无害），防 CHECK 面膨胀。
--
-- 存量校验：违反时给出可执行报错，而不是让 ADD CONSTRAINT 抛裸 23514。
DO $$
DECLARE
  bad_history bigint;
  bad_identity bigint;
BEGIN
  SELECT count(*) INTO bad_history
    FROM product_price_history
   WHERE (from_price IS NOT NULL AND from_price < 0)
      OR (to_price IS NOT NULL AND to_price < 0);
  SELECT count(*) INTO bad_identity
    FROM products
   WHERE name = '' OR code = '';
  IF bad_history > 0 OR bad_identity > 0 THEN
    RAISE EXCEPTION
      '商品域存量数据违反身份/价格史不变量（负价格史 % 行、空身份商品 % 行）；请先订正数据再跑本迁移',
      bad_history, bad_identity;
  END IF;
END $$;

-- [#手写 check] Prisma schema 无 CHECK 语法
ALTER TABLE "public"."product_price_history"
  ADD CONSTRAINT "product_price_history_amounts_non_negative"
  CHECK (("from_price" IS NULL OR "from_price" >= 0) AND ("to_price" IS NULL OR "to_price" >= 0));

-- [#手写 check] Prisma schema 无 CHECK 语法
ALTER TABLE "public"."products"
  ADD CONSTRAINT "products_identity_non_empty"
  CHECK ("name" <> '' AND "code" <> '');
