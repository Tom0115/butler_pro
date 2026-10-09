/*
  换货退役（2026-10-09 纯退货定稿）：退换货复合单 → 纯退货单。
  dev 库 sale_return_orders 为空表，直接删列零数据迁移。
  注意：不携带 diff 生成的 products/sales_order_items trgm 索引 DROP——
  那两个 GIN 索引是 20261008085851 手工 SQL 建的（schema 不建模），
  属 diff 漂移误报，删了会废掉全文检索。
*/

-- AlterTable
ALTER TABLE "sale_return_items" DROP COLUMN "direction";

-- AlterTable
ALTER TABLE "sale_return_orders" DROP COLUMN "diff_amount",
DROP COLUMN "exchange_amount",
DROP COLUMN "type";

-- DropEnum
DROP TYPE "SaleReturnType";
