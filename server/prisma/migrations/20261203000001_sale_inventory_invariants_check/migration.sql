DO $$
DECLARE
  bad_sale_item_price bigint;
  bad_return_item_price bigint;
  bad_sale_scatter bigint;
  bad_return_scatter bigint;
  bad_inv_zero bigint;
  bad_inv_biz_type bigint;
BEGIN
  SELECT count(*) INTO bad_sale_item_price
    FROM sales_order_items
   WHERE pre_discount_unit_price < 0 OR final_unit_price > pre_discount_unit_price;
  SELECT count(*) INTO bad_return_item_price
    FROM sale_return_items
   WHERE pre_discount_unit_price < 0 OR final_unit_price > pre_discount_unit_price;
  SELECT count(*) INTO bad_sale_scatter
    FROM sales_orders
   WHERE customer_id IS NULL AND settlement <> 'cash'::"SettlementType";
  SELECT count(*) INTO bad_return_scatter
    FROM sale_return_orders
   WHERE customer_id IS NULL AND settlement <> 'cash'::"SettlementType";
  SELECT count(*) INTO bad_inv_zero
    FROM inventory_records
   WHERE change_qty = 0;
  SELECT count(*) INTO bad_inv_biz_type
    FROM inventory_records
   WHERE biz_type NOT IN (
     'init', 'purchase_in', 'sale_out', 'sale_return',
     'adjust', 'reverse_sale', 'reverse_purchase', 'reverse_return'
   );
  IF bad_sale_item_price > 0
     OR bad_return_item_price > 0
     OR bad_sale_scatter > 0
     OR bad_return_scatter > 0
     OR bad_inv_zero > 0
     OR bad_inv_biz_type > 0 THEN
    RAISE EXCEPTION
      '存量数据违反销售/库存不变量（销售行价 %、退货行价 %、散客销售赊账 %、散客退货赊账 %、零变动流水 %、非法流水类型 %）；请先订正数据再跑本迁移',
      bad_sale_item_price, bad_return_item_price, bad_sale_scatter,
      bad_return_scatter, bad_inv_zero, bad_inv_biz_type;
  END IF;
END $$;

ALTER TABLE "public"."sales_order_items"
  ADD CONSTRAINT "sales_order_items_price_bounds"
  CHECK ("pre_discount_unit_price" >= 0 AND "final_unit_price" <= "pre_discount_unit_price");

ALTER TABLE "public"."sale_return_items"
  ADD CONSTRAINT "sale_return_items_price_bounds"
  CHECK ("pre_discount_unit_price" >= 0 AND "final_unit_price" <= "pre_discount_unit_price");

ALTER TABLE "public"."sales_orders"
  ADD CONSTRAINT "sales_orders_scatter_cash_only"
  CHECK ("customer_id" IS NOT NULL OR "settlement" = 'cash'::"SettlementType");

ALTER TABLE "public"."sale_return_orders"
  ADD CONSTRAINT "sale_return_orders_scatter_cash_only"
  CHECK ("customer_id" IS NOT NULL OR "settlement" = 'cash'::"SettlementType");

ALTER TABLE "public"."inventory_records"
  ADD CONSTRAINT "inventory_records_change_qty_nonzero"
  CHECK ("change_qty" <> 0);

ALTER TABLE "public"."inventory_records"
  DROP CONSTRAINT "inventory_records_biz_type_check",
  ADD CONSTRAINT "inventory_records_biz_type_check"
  CHECK (
    "biz_type" IN (
      'init', 'purchase_in', 'sale_out', 'sale_return',
      'adjust', 'reverse_sale', 'reverse_purchase', 'reverse_return'
    )
  );
