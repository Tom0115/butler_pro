-- CreateEnum
CREATE TYPE "PaymentStatus" AS ENUM ('completed', 'cancelled');

-- CreateEnum
CREATE TYPE "SettlementType" AS ENUM ('cash', 'credit');

-- AlterTable
ALTER TABLE "sale_return_orders" ADD COLUMN     "settlement" "SettlementType" NOT NULL DEFAULT 'cash';

-- AlterTable
ALTER TABLE "sales_orders" ADD COLUMN     "settlement" "SettlementType" NOT NULL DEFAULT 'cash';

-- CreateTable
CREATE TABLE "payments" (
    "id" BIGSERIAL NOT NULL,
    "payment_no" VARCHAR(32) NOT NULL,
    "customer_id" BIGINT NOT NULL,
    "status" "PaymentStatus" NOT NULL DEFAULT 'completed',
    "amount" DECIMAL(12,2) NOT NULL,
    "payment_date" DATE NOT NULL,
    "method" VARCHAR(50),
    "cancel_reason" VARCHAR(200),
    "cancelled_by" BIGINT,
    "cancelled_at" TIMESTAMP(3),
    "remark" VARCHAR(200),
    "creator_id" BIGINT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "payments_payment_no_key" ON "payments"("payment_no");

-- CreateIndex
CREATE INDEX "payments_customer_id_payment_date_idx" ON "payments"("customer_id", "payment_date");

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- 角色权限数据更新（2026-10-13 资金往来回归）：管理员/店员补 fund.view/manage
-- （收款录入是日常操作——老板收钱、操作员记账）；fund.void 仅管理员
-- （作废收款影响客户余额，需谨慎）
UPDATE roles SET permissions = (
  SELECT jsonb_agg(DISTINCT x) FROM jsonb_array_elements(
    permissions || '["fund.view","fund.manage"]'::jsonb
  ) AS t(x)
) WHERE name IN ('管理员', '店员');
UPDATE roles SET permissions = (
  SELECT jsonb_agg(DISTINCT x) FROM jsonb_array_elements(
    permissions || '["fund.void"]'::jsonb
  ) AS t(x)
) WHERE name = '管理员';
