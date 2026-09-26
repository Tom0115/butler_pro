-- CreateEnum
CREATE TYPE "SalesInvoiceType" AS ENUM ('none', 'general', 'special');

-- AlterTable
ALTER TABLE "sales_orders" ADD COLUMN     "invoice_date" DATE,
ADD COLUMN     "invoice_no" VARCHAR(20),
ADD COLUMN     "invoice_type" "SalesInvoiceType" NOT NULL DEFAULT 'none';
