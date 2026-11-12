-- 商品 name_norm / spec_norm 改为可空：NULL=未知/未计算/无规格，语义更准确；非唯一派生列，NULL 不影响排序（关键词非空时 NULL 与旧空串同样落 ELSE 档）。品牌/单位 name_norm 仍为判重唯一键，保持 NOT NULL。
ALTER TABLE "products" ALTER COLUMN "name_norm" DROP NOT NULL,
ALTER COLUMN "name_norm" DROP DEFAULT,
ALTER COLUMN "spec_norm" DROP NOT NULL,
ALTER COLUMN "spec_norm" DROP DEFAULT;
