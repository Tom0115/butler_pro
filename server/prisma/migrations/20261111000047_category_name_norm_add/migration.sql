-- 分类名归一唯一（A 方案，与品牌/单位/客户对齐）M1：先加可空 name_norm 列，由 db:backfill:name-norm 回填后由 M2 收紧。
ALTER TABLE "categories" ADD COLUMN "name_norm" text;
