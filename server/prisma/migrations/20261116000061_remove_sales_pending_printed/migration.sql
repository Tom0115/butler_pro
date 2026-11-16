DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "public"."sales_orders" WHERE "status"::text = 'pending') THEN
    RAISE EXCEPTION 'sales_orders still contains pending rows; migrate or clean them before dropping the enum value';
  END IF;
END $$;

ALTER TABLE "public"."sales_orders" DROP COLUMN "printed";
ALTER TABLE "public"."sale_return_orders" DROP COLUMN "printed";

CREATE TYPE "SalesOrderStatus_new" AS ENUM ('completed', 'cancelled');

ALTER TABLE "public"."sales_orders" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "public"."sales_orders"
  ALTER COLUMN "status" TYPE "SalesOrderStatus_new"
  USING "status"::text::"SalesOrderStatus_new";

DROP TYPE "SalesOrderStatus";
ALTER TYPE "SalesOrderStatus_new" RENAME TO "SalesOrderStatus";
ALTER TABLE "public"."sales_orders" ALTER COLUMN "status" SET DEFAULT 'completed';
