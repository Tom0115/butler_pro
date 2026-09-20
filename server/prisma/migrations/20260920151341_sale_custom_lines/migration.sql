-- DropForeignKey
ALTER TABLE "sales_order_items" DROP CONSTRAINT "sales_order_items_product_id_fkey";

-- AlterTable
ALTER TABLE "sales_order_items" ADD COLUMN     "product_name" VARCHAR(200),
ADD COLUMN     "unit_name" VARCHAR(20),
ALTER COLUMN "product_id" DROP NOT NULL;

-- AddForeignKey
ALTER TABLE "sales_order_items" ADD CONSTRAINT "sales_order_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE SET NULL ON UPDATE CASCADE;
