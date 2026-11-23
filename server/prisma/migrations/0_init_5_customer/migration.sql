CREATE TABLE "public"."customers" (
    "id" BIGSERIAL NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "phone" VARCHAR(20),
    "remark" VARCHAR(200),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "address" VARCHAR(200),
    "bank_account" VARCHAR(50),
    "bank_name" VARCHAR(100),
    "contact" VARCHAR(50),
    "email" VARCHAR(100),
    "tax_no" VARCHAR(50),
    "wechat" VARCHAR(50),
    "status" "public"."CustomerStatus" NOT NULL DEFAULT 'enabled',
    "version" INTEGER NOT NULL DEFAULT 0,
    "creator_id" BIGINT,
    "search_token" TEXT NOT NULL DEFAULT '',
    "name_norm" TEXT NOT NULL,

    CONSTRAINT "customers_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "customers_name_key" ON "public"."customers"("name" ASC);
CREATE UNIQUE INDEX "customers_name_norm_key" ON "public"."customers"("name_norm" ASC);
CREATE INDEX "customers_creator_id_idx" ON "public"."customers"("creator_id" ASC);
