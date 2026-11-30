-- AlterTable
ALTER TABLE "products" ALTER COLUMN "spec" SET DATA TYPE VARCHAR(100);

-- AlterTable
ALTER TABLE "sale_return_items" ALTER COLUMN "spec" SET DATA TYPE VARCHAR(100);

-- AlterTable
ALTER TABLE "sales_order_items" ALTER COLUMN "spec" SET DATA TYPE VARCHAR(100);
