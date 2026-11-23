CREATE TABLE "public"."brands" (
    "id" BIGSERIAL NOT NULL,
    "name" VARCHAR(50) NOT NULL,
    "remark" VARCHAR(200),
    "creator_id" BIGINT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "status" "public"."BrandStatus" NOT NULL DEFAULT 'enabled',
    "search_token" TEXT NOT NULL DEFAULT '',
    "version" INTEGER NOT NULL DEFAULT 0,
    "name_norm" TEXT NOT NULL,

    CONSTRAINT "brands_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "public"."units" (
    "id" BIGSERIAL NOT NULL,
    "name" VARCHAR(50) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "status" "public"."UnitStatus" NOT NULL DEFAULT 'enabled',
    "version" INTEGER NOT NULL DEFAULT 0,
    "name_norm" TEXT NOT NULL,

    CONSTRAINT "units_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "public"."categories" (
    "id" BIGSERIAL NOT NULL,
    "name" VARCHAR(50) NOT NULL,
    "parent_id" BIGINT,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "name_norm" TEXT NOT NULL,

    CONSTRAINT "categories_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "public"."products" (
    "id" BIGSERIAL NOT NULL,
    "code" VARCHAR(32) NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "aliases" VARCHAR(500),
    "search_text" TEXT NOT NULL,
    "category_id" BIGINT,
    "brand_id" BIGINT,
    "spec" VARCHAR(50),
    "unit_id" BIGINT NOT NULL,
    "sale_price" DECIMAL(12,2) NOT NULL,
    "min_stock" DECIMAL(12,2),
    "max_stock" DECIMAL(12,2),
    "status" "public"."ProductStatus" NOT NULL DEFAULT 'enabled',
    "remark" VARCHAR(500),
    "creator_id" BIGINT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "purchase_price" DECIMAL(12,2),
    "version" INTEGER NOT NULL DEFAULT 0,
    "dup_key" TEXT NOT NULL,
    "name_norm" TEXT,
    "spec_norm" TEXT,

    CONSTRAINT "products_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "public"."product_price_history" (
    "id" BIGSERIAL NOT NULL,
    "product_id" BIGINT NOT NULL,
    "target" "public"."PriceTarget" NOT NULL,
    "from_price" DECIMAL(12,2),
    "to_price" DECIMAL(12,2),
    "username" VARCHAR(50),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "product_price_history_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "public"."product_code_counters" (
    "scope" VARCHAR(32) NOT NULL,
    "seq" BIGINT NOT NULL,

    CONSTRAINT "product_code_counters_pkey" PRIMARY KEY ("scope")
);

CREATE UNIQUE INDEX "brands_name_key" ON "public"."brands"("name" ASC);
CREATE UNIQUE INDEX "brands_name_norm_key" ON "public"."brands"("name_norm" ASC);
CREATE INDEX "brands_creator_id_idx" ON "public"."brands"("creator_id" ASC);
CREATE INDEX "brands_status_id_idx" ON "public"."brands"("status" ASC, "id" ASC);
-- [#手写 trgm] Prisma 无 GIN / opclass 语法
CREATE INDEX "brands_name_trgm_idx" ON "public"."brands" USING GIN ("name" gin_trgm_ops);
-- [#手写 trgm] Prisma 无 GIN / opclass 语法
CREATE INDEX "brands_search_token_trgm_idx" ON "public"."brands" USING GIN ("search_token" gin_trgm_ops);

CREATE UNIQUE INDEX "units_name_key" ON "public"."units"("name" ASC);
CREATE UNIQUE INDEX "units_name_norm_key" ON "public"."units"("name_norm" ASC);
CREATE INDEX "units_status_id_idx" ON "public"."units"("status" ASC, "id" ASC);

CREATE INDEX "categories_parent_id_idx" ON "public"."categories"("parent_id" ASC);
-- [#手写 partial-index] Prisma 无部分索引语法
CREATE UNIQUE INDEX categories_name_parent_norm_key ON public.categories USING btree (name_norm, parent_id) WHERE (parent_id IS NOT NULL);
-- [#手写 partial-index] Prisma 无部分索引语法
CREATE UNIQUE INDEX categories_name_root_norm_key ON public.categories USING btree (name_norm) WHERE (parent_id IS NULL);
-- [#手写 partial-index] Prisma 无部分索引语法
CREATE UNIQUE INDEX categories_parent_sort_uidx ON public.categories USING btree (parent_id, sort_order) WHERE (parent_id IS NOT NULL);
-- [#手写 partial-index] Prisma 无部分索引语法
CREATE UNIQUE INDEX categories_root_sort_uidx ON public.categories USING btree (sort_order) WHERE (parent_id IS NULL);

CREATE UNIQUE INDEX "products_code_key" ON "public"."products"("code" ASC);
-- [#手写 expr-index] Prisma 无函数索引语法
CREATE UNIQUE INDEX products_code_lower_key ON public.products USING btree (lower((code)::text));
CREATE UNIQUE INDEX "products_dup_key_key" ON "public"."products"("dup_key" ASC);
CREATE INDEX "products_brand_id_idx" ON "public"."products"("brand_id" ASC);
CREATE INDEX "products_category_id_idx" ON "public"."products"("category_id" ASC);
CREATE INDEX "products_creator_id_idx" ON "public"."products"("creator_id" ASC);
CREATE INDEX "products_name_norm_idx" ON "public"."products"("name_norm" ASC);
CREATE INDEX "products_spec_norm_idx" ON "public"."products"("spec_norm" ASC);
CREATE INDEX "products_status_id_idx" ON "public"."products"("status" ASC, "id" ASC);
CREATE INDEX "products_unit_id_idx" ON "public"."products"("unit_id" ASC);
-- [#手写 trgm] Prisma 无 GIN / opclass 语法
CREATE INDEX "products_search_text_trgm_idx" ON "public"."products" USING GIN ("search_text" gin_trgm_ops);

CREATE INDEX "product_price_history_product_id_created_at_idx" ON "public"."product_price_history"("product_id" ASC, "created_at" DESC);

ALTER TABLE "public"."brands" ADD CONSTRAINT "brands_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "public"."users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "public"."categories" ADD CONSTRAINT "categories_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "public"."categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "public"."products" ADD CONSTRAINT "products_brand_id_fkey" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "public"."products" ADD CONSTRAINT "products_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "public"."products" ADD CONSTRAINT "products_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "public"."users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "public"."products" ADD CONSTRAINT "products_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "public"."units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "public"."product_price_history" ADD CONSTRAINT "product_price_history_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE CASCADE ON UPDATE CASCADE;
