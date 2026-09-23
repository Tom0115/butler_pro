-- 分类移除启停态（2026-09-23 决策）：分类被引用不可删（F2），退出流通走删除而非停用。
-- 开发库当前无 disabled 行，删列无数据损失；品牌/单位启停能力不变。
ALTER TABLE "categories" DROP COLUMN "status";

DROP TYPE "CategoryStatus";
