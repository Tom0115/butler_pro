-- AlterTable：现结流水关联结构化（不再依赖可变的 remark 文本前缀）
ALTER TABLE "payment_records" ADD COLUMN "settle_order_no" VARCHAR(32);

-- 回填存量：remark 形如 '销售单现结:<orderNo>' 的流水迁移到结构化列
UPDATE "payment_records"
SET "settle_order_no" = substring("remark" from '^销售单现结:(.+)$')
WHERE "remark" LIKE '销售单现结:%';

-- CreateIndex
CREATE INDEX "payment_records_settle_order_no_idx" ON "payment_records"("settle_order_no");

-- 部分唯一索引：同一销售单号最多一条现结流水（铁律 13：唯一性交给 DB）
CREATE UNIQUE INDEX "payment_records_settle_order_no_key" ON "payment_records"("settle_order_no") WHERE "settle_order_no" IS NOT NULL;
