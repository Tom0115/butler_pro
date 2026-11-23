CREATE TABLE "public"."sales_orders" (
    "id" BIGSERIAL NOT NULL,
    "order_no" VARCHAR(32) NOT NULL,
    "customer_id" BIGINT,
    "status" "public"."SalesOrderStatus" NOT NULL DEFAULT 'completed',
    "total_amount" DECIMAL(12,2) NOT NULL,
    "sale_date" DATE NOT NULL,
    "completed_at" TIMESTAMPTZ(3) DEFAULT CURRENT_TIMESTAMP,
    "cancel_reason" VARCHAR(200),
    "cancelled_by" BIGINT,
    "cancelled_at" TIMESTAMPTZ(3),
    "remark" VARCHAR(500),
    "creator_id" BIGINT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "discount_amount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "tax_total" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "invoice_date" DATE,
    "invoice_no" VARCHAR(20),
    "invoice_type" "public"."SalesInvoiceType" NOT NULL DEFAULT 'none',
    "settlement" "public"."SettlementType" NOT NULL DEFAULT 'cash',
    "version" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "sales_orders_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "public"."sales_order_items" (
    "id" BIGSERIAL NOT NULL,
    "sales_order_id" BIGINT NOT NULL,
    "product_id" BIGINT,
    "qty" DECIMAL(12,2) NOT NULL,
    "final_unit_price" DECIMAL(12,2) NOT NULL,
    "discount_rate" DECIMAL(5,2) NOT NULL DEFAULT 100,
    "line_amount" DECIMAL(12,2) NOT NULL,
    "remark" VARCHAR(200),
    "product_name" VARCHAR(200) NOT NULL,
    "unit_name" VARCHAR(50) NOT NULL,
    "tax_amount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "tax_rate" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "brand_name" VARCHAR(50),
    "product_code" VARCHAR(32),
    "spec" VARCHAR(50),
    "search_text" TEXT,
    "pre_discount_unit_price" DECIMAL(12,2) NOT NULL,

    CONSTRAINT "sales_order_items_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "public"."sale_return_orders" (
    "id" BIGSERIAL NOT NULL,
    "return_no" VARCHAR(32) NOT NULL,
    "sales_order_id" BIGINT,
    "customer_id" BIGINT,
    "status" "public"."SaleReturnStatus" NOT NULL DEFAULT 'completed',
    "return_amount" DECIMAL(12,2) NOT NULL,
    "cancel_reason" VARCHAR(200),
    "cancelled_by" BIGINT,
    "cancelled_at" TIMESTAMPTZ(3),
    "remark" VARCHAR(500),
    "operator_id" BIGINT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "return_date" DATE NOT NULL,
    "settlement" "public"."SettlementType" NOT NULL DEFAULT 'cash',
    "version" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "sale_return_orders_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "public"."sale_return_items" (
    "id" BIGSERIAL NOT NULL,
    "return_order_id" BIGINT NOT NULL,
    "product_id" BIGINT,
    "qty" DECIMAL(12,2) NOT NULL,
    "final_unit_price" DECIMAL(12,2) NOT NULL,
    "line_amount" DECIMAL(12,2) NOT NULL,
    "tax_amount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "tax_rate" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "brand_name" VARCHAR(50),
    "product_code" VARCHAR(32),
    "product_name" VARCHAR(200) NOT NULL,
    "spec" VARCHAR(50),
    "unit_name" VARCHAR(50) NOT NULL,
    "search_text" TEXT,
    "discount_rate" DECIMAL(5,2) NOT NULL DEFAULT 100,
    "remark" VARCHAR(200),
    "pre_discount_unit_price" DECIMAL(12,2) NOT NULL,

    CONSTRAINT "sale_return_items_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "sales_orders_order_no_key" ON "public"."sales_orders"("order_no" ASC);
CREATE INDEX "sales_orders_creator_id_idx" ON "public"."sales_orders"("creator_id" ASC);
CREATE INDEX "sales_orders_customer_id_idx" ON "public"."sales_orders"("customer_id" ASC);
CREATE INDEX "sales_orders_status_sale_date_idx" ON "public"."sales_orders"("status" ASC, "sale_date" ASC);

CREATE INDEX "sales_order_items_product_id_idx" ON "public"."sales_order_items"("product_id" ASC);
CREATE INDEX "sales_order_items_sales_order_id_idx" ON "public"."sales_order_items"("sales_order_id" ASC);
-- [#手写 trgm] Prisma 无 GIN / opclass 语法
CREATE INDEX "sales_order_items_search_text_trgm_idx" ON "public"."sales_order_items" USING GIN ("search_text" gin_trgm_ops);

CREATE UNIQUE INDEX "sale_return_orders_return_no_key" ON "public"."sale_return_orders"("return_no" ASC);
CREATE INDEX "sale_return_orders_customer_id_idx" ON "public"."sale_return_orders"("customer_id" ASC);
CREATE INDEX "sale_return_orders_sales_order_id_idx" ON "public"."sale_return_orders"("sales_order_id" ASC);
CREATE INDEX "sale_return_orders_status_return_date_idx" ON "public"."sale_return_orders"("status" ASC, "return_date" ASC);

CREATE INDEX "sale_return_items_product_id_idx" ON "public"."sale_return_items"("product_id" ASC);
CREATE INDEX "sale_return_items_return_order_id_idx" ON "public"."sale_return_items"("return_order_id" ASC);
-- [#手写 trgm] Prisma 无 GIN / opclass 语法
CREATE INDEX "sale_return_items_search_text_trgm_idx" ON "public"."sale_return_items" USING GIN ("search_text" gin_trgm_ops);

-- [#手写 check] Prisma 无 CHECK
ALTER TABLE sales_orders ADD CONSTRAINT sales_orders_amounts_non_negative CHECK (((total_amount >= (0)::numeric) AND (tax_total >= (0)::numeric) AND (discount_amount >= (0)::numeric)));
-- [#手写 check] Prisma 无 CHECK
ALTER TABLE sales_order_items ADD CONSTRAINT sales_order_items_amounts_non_negative CHECK (((final_unit_price >= (0)::numeric) AND (line_amount >= (0)::numeric) AND (tax_amount >= (0)::numeric)));
-- [#手写 check] Prisma 无 CHECK
ALTER TABLE sales_order_items ADD CONSTRAINT sales_order_items_qty_positive CHECK ((qty > (0)::numeric));
-- [#手写 check] Prisma 无 CHECK
ALTER TABLE sales_order_items ADD CONSTRAINT sales_order_items_rates_in_range CHECK (((tax_rate >= (0)::numeric) AND (tax_rate <= (100)::numeric) AND (discount_rate >= (0)::numeric) AND (discount_rate <= (100)::numeric)));
-- [#手写 check] Prisma 无 CHECK
ALTER TABLE sale_return_orders ADD CONSTRAINT sale_return_orders_amount_non_negative CHECK ((return_amount >= (0)::numeric));
-- [#手写 check] Prisma 无 CHECK
ALTER TABLE sale_return_items ADD CONSTRAINT sale_return_items_amounts_non_negative CHECK (((final_unit_price >= (0)::numeric) AND (line_amount >= (0)::numeric) AND (tax_amount >= (0)::numeric)));
-- [#手写 check] Prisma 无 CHECK
ALTER TABLE sale_return_items ADD CONSTRAINT sale_return_items_qty_positive CHECK ((qty > (0)::numeric));
-- [#手写 check] Prisma 无 CHECK
ALTER TABLE sale_return_items ADD CONSTRAINT sale_return_items_rates_in_range CHECK (((tax_rate >= (0)::numeric) AND (tax_rate <= (100)::numeric) AND (discount_rate >= (0)::numeric) AND (discount_rate <= (100)::numeric)));

ALTER TABLE "public"."sales_orders" ADD CONSTRAINT "sales_orders_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "public"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "public"."sales_orders" ADD CONSTRAINT "sales_orders_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "public"."sales_order_items" ADD CONSTRAINT "sales_order_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "public"."sales_order_items" ADD CONSTRAINT "sales_order_items_sales_order_id_fkey" FOREIGN KEY ("sales_order_id") REFERENCES "public"."sales_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "public"."sale_return_orders" ADD CONSTRAINT "sale_return_orders_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "public"."sale_return_orders" ADD CONSTRAINT "sale_return_orders_operator_id_fkey" FOREIGN KEY ("operator_id") REFERENCES "public"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "public"."sale_return_orders" ADD CONSTRAINT "sale_return_orders_sales_order_id_fkey" FOREIGN KEY ("sales_order_id") REFERENCES "public"."sales_orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "public"."sale_return_items" ADD CONSTRAINT "sale_return_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "public"."sale_return_items" ADD CONSTRAINT "sale_return_items_return_order_id_fkey" FOREIGN KEY ("return_order_id") REFERENCES "public"."sale_return_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
