-- CreateEnum
CREATE TYPE "SaleReturnStatus" AS ENUM ('completed', 'cancelled');

-- CreateEnum
CREATE TYPE "SaleReturnType" AS ENUM ('return', 'exchange');

-- CreateTable
CREATE TABLE "sale_return_orders" (
    "id" BIGSERIAL NOT NULL,
    "return_no" VARCHAR(32) NOT NULL,
    "type" "SaleReturnType" NOT NULL,
    "sales_order_id" BIGINT,
    "customer_id" BIGINT,
    "status" "SaleReturnStatus" NOT NULL DEFAULT 'completed',
    "return_amount" DECIMAL(12,2) NOT NULL,
    "exchange_amount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "diff_amount" DECIMAL(12,2) NOT NULL,
    "refund_method" "PaymentMethod" NOT NULL,
    "cancel_reason" VARCHAR(200),
    "cancelled_by" BIGINT,
    "cancelled_at" TIMESTAMP(3),
    "remark" VARCHAR(500),
    "operator_id" BIGINT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sale_return_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sale_return_items" (
    "id" BIGSERIAL NOT NULL,
    "return_order_id" BIGINT NOT NULL,
    "direction" VARCHAR(10) NOT NULL,
    "product_id" BIGINT NOT NULL,
    "qty" DECIMAL(12,2) NOT NULL,
    "unit_price" DECIMAL(12,2) NOT NULL,
    "cost_price" DECIMAL(12,4),
    "amount" DECIMAL(12,2) NOT NULL,

    CONSTRAINT "sale_return_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "sale_return_orders_return_no_key" ON "sale_return_orders"("return_no");

-- CreateIndex
CREATE INDEX "sale_return_orders_sales_order_id_idx" ON "sale_return_orders"("sales_order_id");

-- CreateIndex
CREATE INDEX "sale_return_orders_customer_id_idx" ON "sale_return_orders"("customer_id");

-- CreateIndex
CREATE INDEX "sale_return_items_return_order_id_idx" ON "sale_return_items"("return_order_id");

-- CreateIndex
CREATE INDEX "sale_return_items_product_id_idx" ON "sale_return_items"("product_id");

-- AddForeignKey
ALTER TABLE "sale_return_orders" ADD CONSTRAINT "sale_return_orders_sales_order_id_fkey" FOREIGN KEY ("sales_order_id") REFERENCES "sales_orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale_return_orders" ADD CONSTRAINT "sale_return_orders_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale_return_orders" ADD CONSTRAINT "sale_return_orders_operator_id_fkey" FOREIGN KEY ("operator_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale_return_items" ADD CONSTRAINT "sale_return_items_return_order_id_fkey" FOREIGN KEY ("return_order_id") REFERENCES "sale_return_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale_return_items" ADD CONSTRAINT "sale_return_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
