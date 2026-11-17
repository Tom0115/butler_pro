ALTER TABLE "public"."sales_order_items" RENAME COLUMN "amount" TO "line_amount";
ALTER TABLE "public"."sale_return_items" RENAME COLUMN "amount" TO "line_amount";
ALTER TABLE "public"."purchase_items" RENAME COLUMN "unit_price" TO "purchase_unit_price";
ALTER TABLE "public"."purchase_items" RENAME COLUMN "amount" TO "line_amount";
