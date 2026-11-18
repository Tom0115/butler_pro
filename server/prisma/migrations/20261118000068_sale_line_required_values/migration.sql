TRUNCATE TABLE "public"."sale_return_items", "public"."sale_return_orders", "public"."sales_order_items", "public"."sales_orders" RESTART IDENTITY CASCADE;
ALTER TABLE "public"."sales_order_items" ALTER COLUMN "product_name" SET NOT NULL;
ALTER TABLE "public"."sales_order_items" ALTER COLUMN "unit_name" SET NOT NULL;
ALTER TABLE "public"."sales_order_items" ALTER COLUMN "pre_discount_unit_price" SET NOT NULL;
ALTER TABLE "public"."sale_return_items" ALTER COLUMN "product_name" SET NOT NULL;
ALTER TABLE "public"."sale_return_items" ALTER COLUMN "unit_name" SET NOT NULL;
ALTER TABLE "public"."sale_return_items" ALTER COLUMN "pre_discount_unit_price" SET NOT NULL;
