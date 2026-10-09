/*
  退货单字段补齐（2026-10-09 定稿）：return_date 业务日期（存量回填制单日期）、
  printed 凭证打印状态、明细商品身份快照（对齐销售明细——存量行为空，展示层回退档案值）。
  手工修正两处：剔除 diff 误报的 trgm 索引 DROP（坑 61）；return_date 先可空回填再收紧
  NOT NULL（表非空，直接加 NOT NULL 无默认不可执行）。
*/

-- AlterTable
ALTER TABLE "sale_return_items" ADD COLUMN     "brand_name" VARCHAR(50),
ADD COLUMN     "product_code" VARCHAR(32),
ADD COLUMN     "product_name" VARCHAR(200),
ADD COLUMN     "spec" VARCHAR(50),
ADD COLUMN     "unit_name" VARCHAR(20);

-- AlterTable
ALTER TABLE "sale_return_orders" ADD COLUMN "printed" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "sale_return_orders" ADD COLUMN "return_date" DATE;
UPDATE "sale_return_orders" SET "return_date" = "created_at"::date;
ALTER TABLE "sale_return_orders" ALTER COLUMN "return_date" SET NOT NULL;

-- CreateIndex
CREATE INDEX "sale_return_orders_status_return_date_idx" ON "sale_return_orders"("status", "return_date");
