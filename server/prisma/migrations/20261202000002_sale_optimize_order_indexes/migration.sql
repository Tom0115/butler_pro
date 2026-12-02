-- DropIndex
DROP INDEX "sale_return_orders_status_return_date_idx";

-- DropIndex
DROP INDEX "sales_orders_customer_id_idx";

-- DropIndex
DROP INDEX "sales_orders_status_sale_date_idx";

-- CreateIndex
CREATE INDEX "sale_return_orders_operator_id_idx" ON "sale_return_orders"("operator_id");

-- CreateIndex
CREATE INDEX "sale_return_orders_return_date_id_idx" ON "sale_return_orders"("return_date" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "sale_return_orders_status_return_date_id_idx" ON "sale_return_orders"("status", "return_date" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "sales_orders_customer_id_status_sale_date_id_idx" ON "sales_orders"("customer_id", "status", "sale_date" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "sales_orders_sale_date_id_idx" ON "sales_orders"("sale_date" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "sales_orders_status_sale_date_id_idx" ON "sales_orders"("status", "sale_date" DESC, "id" DESC);
