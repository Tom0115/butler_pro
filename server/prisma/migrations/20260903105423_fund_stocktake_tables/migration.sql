-- CreateEnum
CREATE TYPE "PaymentType" AS ENUM ('receipt', 'payment');

-- CreateEnum
CREATE TYPE "StocktakeStatus" AS ENUM ('draft', 'confirmed', 'cancelled');

-- CreateTable
CREATE TABLE "payment_records" (
    "id" BIGSERIAL NOT NULL,
    "payment_no" VARCHAR(32) NOT NULL,
    "type" "PaymentType" NOT NULL,
    "customer_id" BIGINT,
    "supplier_id" BIGINT,
    "amount" DECIMAL(12,2) NOT NULL,
    "payment_method" "PaymentMethod" NOT NULL,
    "biz_date" DATE NOT NULL,
    "remark" VARCHAR(500),
    "creator_id" BIGINT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payment_records_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stocktakings" (
    "id" BIGSERIAL NOT NULL,
    "stocktake_no" VARCHAR(32) NOT NULL,
    "status" "StocktakeStatus" NOT NULL DEFAULT 'draft',
    "diff_amount" DECIMAL(12,2),
    "confirmed_by" BIGINT,
    "confirmed_at" TIMESTAMP(3),
    "remark" VARCHAR(500),
    "operator_id" BIGINT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "stocktakings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stocktaking_items" (
    "id" BIGSERIAL NOT NULL,
    "stocktake_id" BIGINT NOT NULL,
    "product_id" BIGINT NOT NULL,
    "book_qty" DECIMAL(12,2) NOT NULL,
    "actual_qty" DECIMAL(12,2),
    "diff_qty" DECIMAL(12,2),

    CONSTRAINT "stocktaking_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "payment_records_payment_no_key" ON "payment_records"("payment_no");

-- CreateIndex
CREATE INDEX "payment_records_customer_id_idx" ON "payment_records"("customer_id");

-- CreateIndex
CREATE INDEX "payment_records_supplier_id_idx" ON "payment_records"("supplier_id");

-- CreateIndex
CREATE INDEX "payment_records_biz_date_idx" ON "payment_records"("biz_date");

-- CreateIndex
CREATE UNIQUE INDEX "stocktakings_stocktake_no_key" ON "stocktakings"("stocktake_no");

-- CreateIndex
CREATE INDEX "stocktaking_items_stocktake_id_idx" ON "stocktaking_items"("stocktake_id");

-- CreateIndex
CREATE INDEX "stocktaking_items_product_id_idx" ON "stocktaking_items"("product_id");

-- AddForeignKey
ALTER TABLE "payment_records" ADD CONSTRAINT "payment_records_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_records" ADD CONSTRAINT "payment_records_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_records" ADD CONSTRAINT "payment_records_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stocktakings" ADD CONSTRAINT "stocktakings_operator_id_fkey" FOREIGN KEY ("operator_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stocktaking_items" ADD CONSTRAINT "stocktaking_items_stocktake_id_fkey" FOREIGN KEY ("stocktake_id") REFERENCES "stocktakings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stocktaking_items" ADD CONSTRAINT "stocktaking_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
