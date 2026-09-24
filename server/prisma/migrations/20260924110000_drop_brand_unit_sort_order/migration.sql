-- 品牌/单位砍 sortOrder（2026-09-24）：消费侧靠联想/短下拉，顺序不承载查找效率；
-- 且无批量排序端点、单位页无编辑入口，字段实为常量（max+1 追加 ≡ id 单调递增）。
-- 展示口径改为 id 升序——存量顺序零变化（sort_order 从未偏离 id 序），分类的 sort_order 保留。

-- AlterTable
ALTER TABLE "brands" DROP COLUMN "sort_order";

-- AlterTable
ALTER TABLE "units" DROP COLUMN "sort_order";
