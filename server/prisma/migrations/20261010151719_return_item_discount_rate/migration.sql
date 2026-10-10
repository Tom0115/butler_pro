-- AlterTable
-- 折扣率存档（2026-10-10 对齐销售明细：面价×折扣率=折后的计算器结构）；默认 100 = 无折扣，
-- 存量行默认 100 数学等价（原退回单价即折后价）
ALTER TABLE "sale_return_items" ADD COLUMN "discount_rate" DECIMAL(5,2) NOT NULL DEFAULT 100;
