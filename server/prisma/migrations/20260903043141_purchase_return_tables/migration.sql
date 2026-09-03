-- CreateEnum
CREATE TYPE "PurchaseReturnStatus" AS ENUM ('completed', 'cancelled');

-- CreateTable
CREATE TABLE "purchase_return_orders" (
    "id" BIGSERIAL NOT NULL,
    "return_no" VARCHAR(32) NOT NULL,
    "supplier_id" BIGINT NOT NULL,
    "purchase_order_id" BIGINT,
    "status" "PurchaseReturnStatus" NOT NULL DEFAULT 'completed',
    "total_amount" DECIMAL(12,2) NOT NULL,
    "remark" VARCHAR(500),
    "creator_id" BIGINT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "purchase_return_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "purchase_return_items" (
    "id" BIGSERIAL NOT NULL,
    "return_order_id" BIGINT NOT NULL,
    "product_id" BIGINT NOT NULL,
    "qty" DECIMAL(12,2) NOT NULL,
    "unit_price" DECIMAL(12,2) NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,

    CONSTRAINT "purchase_return_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "purchase_return_orders_return_no_key" ON "purchase_return_orders"("return_no");

-- CreateIndex
CREATE INDEX "purchase_return_orders_supplier_id_idx" ON "purchase_return_orders"("supplier_id");

-- CreateIndex
CREATE INDEX "purchase_return_orders_purchase_order_id_idx" ON "purchase_return_orders"("purchase_order_id");

-- CreateIndex
CREATE INDEX "purchase_return_items_return_order_id_idx" ON "purchase_return_items"("return_order_id");

-- CreateIndex
CREATE INDEX "purchase_return_items_product_id_idx" ON "purchase_return_items"("product_id");

-- AddForeignKey
ALTER TABLE "purchase_return_orders" ADD CONSTRAINT "purchase_return_orders_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_return_orders" ADD CONSTRAINT "purchase_return_orders_purchase_order_id_fkey" FOREIGN KEY ("purchase_order_id") REFERENCES "purchase_orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_return_orders" ADD CONSTRAINT "purchase_return_orders_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_return_items" ADD CONSTRAINT "purchase_return_items_return_order_id_fkey" FOREIGN KEY ("return_order_id") REFERENCES "purchase_return_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_return_items" ADD CONSTRAINT "purchase_return_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
