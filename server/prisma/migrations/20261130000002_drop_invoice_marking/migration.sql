




-- AlterTable
ALTER TABLE "sales_orders" DROP COLUMN "invoice_date",
DROP COLUMN "invoice_no",
DROP COLUMN "invoice_type";

-- DropEnum
DROP TYPE "SalesInvoiceType";

