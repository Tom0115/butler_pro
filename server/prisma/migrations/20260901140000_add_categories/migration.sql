-- CreateTable
CREATE TABLE "categories" (
    "id" BIGSERIAL NOT NULL,
    "name" VARCHAR(50) NOT NULL,
    "parent_id" BIGINT,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "categories_pkey" PRIMARY KEY ("id")
);

-- 部分唯一索引：大类名全局唯一 / 小类名同父唯一（9.3 常量规范 + 5.6 唯一约束说明）
CREATE UNIQUE INDEX "categories_name_root_key" ON "categories"("name") WHERE "parent_id" IS NULL;
CREATE UNIQUE INDEX "categories_name_parent_key" ON "categories"("name", "parent_id") WHERE "parent_id" IS NOT NULL;

-- CreateIndex + FK（RESTRICT：有子分类/被商品引用的删除由 DB 兜底）
CREATE INDEX "categories_parent_id_idx" ON "categories"("parent_id");
ALTER TABLE "categories" ADD CONSTRAINT "categories_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
