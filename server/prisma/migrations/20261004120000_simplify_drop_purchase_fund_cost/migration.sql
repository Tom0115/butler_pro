-- 2026-10-04 精简：采购/资金域退役 + 移动加权成本体系退役
-- 删表：purchase_orders(+items)、purchase_receipts(+items)、purchase_return_orders(+items)、payment_records、suppliers
-- 删列：products 成本四件套+默认供应商、customers 期初/信用额度、sales 付款三字段、
--       sale 明细成本快照、sale_return refund_method/成本快照、stocktakings 盈亏金额
-- 删枚举：采购族 + PaymentType/PaymentMethod + SalesPaymentStatus
--（库中无采购/资金数据，20261004 已 pg_dump 备份于项目根 butler-backup-20261004.sql）

ALTER TABLE "products" DROP COLUMN "avg_cost";
ALTER TABLE "products" DROP COLUMN "initial_avg_cost";
ALTER TABLE "products" DROP COLUMN "default_supplier_id";
ALTER TABLE "products" DROP COLUMN "last_cost_price";
ALTER TABLE "products" DROP COLUMN "last_purchase_date";
DROP INDEX IF EXISTS "products_default_supplier_id_idx";

ALTER TABLE "customers" DROP COLUMN "opening_balance";
ALTER TABLE "customers" DROP COLUMN "credit_limit";

ALTER TABLE "sales_orders" DROP COLUMN "paid_amount";
ALTER TABLE "sales_orders" DROP COLUMN "payment_method";
ALTER TABLE "sales_orders" DROP COLUMN "payment_status";

ALTER TABLE "sales_order_items" DROP COLUMN "cost_price";

ALTER TABLE "sale_return_orders" DROP COLUMN "refund_method";

ALTER TABLE "sale_return_items" DROP COLUMN "cost_price";

ALTER TABLE "stocktakings" DROP COLUMN "diff_amount";

DROP TABLE "purchase_return_items";
DROP TABLE "purchase_return_orders";
DROP TABLE "purchase_receipt_items";
DROP TABLE "purchase_receipts";
DROP TABLE "purchase_order_items";
DROP TABLE "purchase_orders";
DROP TABLE "payment_records";
DROP TABLE "suppliers";

DROP TYPE "PurchaseOrderStatus";
DROP TYPE "PurchaseReceiptStatus";
DROP TYPE "PurchaseReturnStatus";
DROP TYPE "PaymentType";
DROP TYPE "PaymentMethod";
DROP TYPE "SalesPaymentStatus";
