-- CreateEnum
CREATE TYPE "OpeningDebtStatus" AS ENUM ('completed', 'cancelled');

-- 坑 61 人工审查：prisma migrate diff 把 schema 外手工建的 trgm 全文检索索引当漂移
-- （products/sale_return_items/sales_order_items 三条 search_text_trgm_idx 的 DROP INDEX
-- 已人工移除，deploy 不得废全文检索）

-- AlterTable
ALTER TABLE "payments" ADD COLUMN     "write_off_amount" DECIMAL(12,2) NOT NULL DEFAULT 0;

-- 角色 jsonb 补码：fund.opening（期初欠款建账，仅管理员；admin 派生自 PERMISSION_CODES 全量）
UPDATE "roles" SET "permissions" = "permissions" || '"fund.opening"'::jsonb
WHERE "name" = 'admin' AND NOT "permissions" @> '"fund.opening"'::jsonb;

-- CreateTable
CREATE TABLE "opening_debts" (
    "id" BIGSERIAL NOT NULL,
    "debt_no" VARCHAR(32) NOT NULL,
    "customer_id" BIGINT NOT NULL,
    "status" "OpeningDebtStatus" NOT NULL DEFAULT 'completed',
    "amount" DECIMAL(12,2) NOT NULL,
    "debt_date" DATE NOT NULL,
    "cancel_reason" VARCHAR(200),
    "cancelled_by" BIGINT,
    "cancelled_at" TIMESTAMP(3),
    "remark" VARCHAR(200),
    "creator_id" BIGINT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "opening_debts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "opening_debts_debt_no_key" ON "opening_debts"("debt_no");

-- CreateIndex
CREATE INDEX "opening_debts_customer_id_debt_date_idx" ON "opening_debts"("customer_id", "debt_date");

-- AddForeignKey
ALTER TABLE "opening_debts" ADD CONSTRAINT "opening_debts_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "opening_debts" ADD CONSTRAINT "opening_debts_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
