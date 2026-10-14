-- CreateEnum
CREATE TYPE "PurchaseStatus" AS ENUM ('completed', 'cancelled');

-- CreateTable
CREATE TABLE "purchase_orders" (
    "id" BIGSERIAL NOT NULL,
    "order_no" VARCHAR(32) NOT NULL,
    "supplier_name" VARCHAR(100),
    "status" "PurchaseStatus" NOT NULL DEFAULT 'completed',
    "total_amount" DECIMAL(12,2) NOT NULL,
    "purchase_date" DATE NOT NULL,
    "cancel_reason" VARCHAR(200),
    "cancelled_by" BIGINT,
    "cancelled_at" TIMESTAMP(3),
    "remark" VARCHAR(500),
    "creator_id" BIGINT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "purchase_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "purchase_items" (
    "id" BIGSERIAL NOT NULL,
    "purchase_id" BIGINT NOT NULL,
    "product_id" BIGINT NOT NULL,
    "product_name" VARCHAR(200) NOT NULL,
    "product_code" VARCHAR(32),
    "brand_name" VARCHAR(50),
    "spec" VARCHAR(50),
    "unit_name" VARCHAR(20),
    "qty" DECIMAL(12,2) NOT NULL,
    "unit_price" DECIMAL(12,2) NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,

    CONSTRAINT "purchase_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "purchase_orders_order_no_key" ON "purchase_orders"("order_no");

-- CreateIndex
CREATE INDEX "purchase_orders_status_purchase_date_idx" ON "purchase_orders"("status", "purchase_date");

-- CreateIndex
CREATE INDEX "purchase_items_purchase_id_idx" ON "purchase_items"("purchase_id");

-- CreateIndex
CREATE INDEX "purchase_items_product_id_idx" ON "purchase_items"("product_id");

-- AddForeignKey
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_items" ADD CONSTRAINT "purchase_items_purchase_id_fkey" FOREIGN KEY ("purchase_id") REFERENCES "purchase_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_items" ADD CONSTRAINT "purchase_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- 角色权限数据更新（2026-10-13 采购域最小回归）：管理员角色补 purchase.view/manage 两码
-- （jsonb 去重合并；店员角色矩阵不加——进货金额即成本信息，店员默认不开放）
UPDATE roles SET permissions = (
  SELECT jsonb_agg(DISTINCT x) FROM jsonb_array_elements(
    permissions || '["purchase.view","purchase.manage"]'::jsonb
  ) AS t(x)
) WHERE name = '管理员';