CREATE TABLE "public"."inventories" (
    "id" BIGSERIAL NOT NULL,
    "product_id" BIGINT NOT NULL,
    "qty" DECIMAL(12,2) NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "inventories_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "public"."inventory_records" (
    "id" BIGSERIAL NOT NULL,
    "product_id" BIGINT NOT NULL,
    "change_qty" DECIMAL(12,2) NOT NULL,
    "after_qty" DECIMAL(12,2) NOT NULL,
    "biz_type" VARCHAR(20) NOT NULL,
    "biz_id" BIGINT,
    "operator_id" BIGINT,
    "remark" VARCHAR(200),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inventory_records_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "inventories_product_id_key" ON "public"."inventories"("product_id" ASC);
CREATE INDEX "inventory_records_product_id_created_at_idx" ON "public"."inventory_records"("product_id" ASC, "created_at" ASC);
CREATE INDEX "inventory_records_biz_type_id_idx" ON "public"."inventory_records"("biz_type" ASC, "id" ASC);

-- [#手写 check] Prisma 无 CHECK
ALTER TABLE "inventory_records"
  ADD CONSTRAINT "inventory_records_biz_type_check"
  CHECK ("biz_type" IN ('init', 'purchase_in', 'sale_out', 'sale_return', 'stocktake', 'adjust', 'reverse_sale', 'reverse_purchase', 'reverse_return'));

ALTER TABLE "public"."inventories" ADD CONSTRAINT "inventories_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "public"."inventory_records" ADD CONSTRAINT "inventory_records_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "public"."inventory_records" ADD CONSTRAINT "inventory_records_operator_id_fkey" FOREIGN KEY ("operator_id") REFERENCES "public"."users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
