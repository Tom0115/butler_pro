ALTER TABLE "public"."sales_order_items" ADD COLUMN "pre_discount_unit_price" numeric(12,2);
ALTER TABLE "public"."sale_return_items" ADD COLUMN "pre_discount_unit_price" numeric(12,2);
UPDATE "public"."sales_order_items"
SET "pre_discount_unit_price" = CASE
  WHEN "discount_rate" > 0 AND "unit_price" IS NOT NULL
    THEN round("unit_price" / ("discount_rate" / 100), 2)
  ELSE "unit_price"
END;
UPDATE "public"."sale_return_items"
SET "pre_discount_unit_price" = CASE
  WHEN "discount_rate" > 0 AND "unit_price" IS NOT NULL
    THEN round("unit_price" / ("discount_rate" / 100), 2)
  ELSE "unit_price"
END;
