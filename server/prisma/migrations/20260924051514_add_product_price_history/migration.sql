-- CreateEnum
CREATE TYPE "PriceTarget" AS ENUM ('sale', 'purchase');

-- CreateTable
CREATE TABLE "product_price_history" (
    "id" BIGSERIAL NOT NULL,
    "product_id" BIGINT NOT NULL,
    "target" "PriceTarget" NOT NULL,
    "from_price" DECIMAL(12,2),
    "to_price" DECIMAL(12,2) NOT NULL,
    "username" VARCHAR(50),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "product_price_history_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "product_price_history_product_id_created_at_idx" ON "product_price_history"("product_id", "created_at" DESC);

-- AddForeignKey
ALTER TABLE "product_price_history" ADD CONSTRAINT "product_price_history_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;
