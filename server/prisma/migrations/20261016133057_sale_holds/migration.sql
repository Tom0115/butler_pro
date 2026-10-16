-- 坑 61 审查：以下三条 DROP INDEX 为 prisma diff 把 schema 外手工 trgm GIN 索引误判漂移，
-- 人工剔除（索引仍需保留，全文检索依赖）：
--   DROP INDEX "products_search_text_trgm_idx";
--   DROP INDEX "sale_return_items_search_text_trgm_idx";
--   DROP INDEX "sales_order_items_search_text_trgm_idx";

-- CreateTable
CREATE TABLE "sale_holds" (
    "id" BIGSERIAL NOT NULL,
    "name" VARCHAR(60) NOT NULL,
    "payload" TEXT NOT NULL,
    "item_count" INTEGER NOT NULL,
    "amount_text" VARCHAR(20) NOT NULL,
    "creator_id" BIGINT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sale_holds_pkey" PRIMARY KEY ("id")
);

-- AddForeignKey
ALTER TABLE "sale_holds" ADD CONSTRAINT "sale_holds_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
