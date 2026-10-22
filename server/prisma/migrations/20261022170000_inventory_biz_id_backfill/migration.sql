-- 存量流水 biz_id / biz_type 回填（2026-10-22 审计）
--
-- 背景：`inventory_records.biz_id` 是多态引用（无 FK），归属完全靠 biz_type 判定。
-- 2026-10-22 之前：
--   - 盘点流水的 biz_id 存的是 **stocktaking_items.id**（不是盘点单头 id），库存页按
--     stocktakings 反查永远对不上；且 item id 与别的盘点单 id 撞车时会显示错单号。
--   - 所有冲正都写裸 `reverse`，无法区分来源（销售改单/作废、退货改单/作废、进货改单/作废），
--     而销售单与退货单/进货单的 id 空间重叠 → 流水页按销售单反查会串单号。
--
-- 本迁移做两件事（都是确定性映射，不靠猜）：
--   1) 盘点：biz_id 从 item id 改为该 item 的 stocktake_id（item 表有 stocktake_id 外键，
--      一对一可查）。只处理「biz_id 命中某个 item id 且不是任何盘点单 id」的行——
--      与盘点单 id 撞车的历史行保持原样（无法区分，宁可不动）。
--   2) 冲正：按 remark 的分类文案拆成 reverse_sale / reverse_purchase / reverse_return。
--      文案与写入点一一对应：'销售单作废回滚'、'单据修改冲正重出'（销售）、
--      '进货单…'、'退货单…'/'作废退货回滚'。无法归类的保持裸 reverse。
--
-- 幂等：两条 UPDATE 都带 biz_type/条件谓词，重复执行不改变结果。

-- ---------------------------------------------------------------------------
-- 1) 盘点流水：item id → 盘点单头 id
-- ---------------------------------------------------------------------------
UPDATE inventory_records r
SET biz_id = i.stocktake_id
FROM stocktaking_items i
WHERE r.biz_type = 'stocktake'
  AND r.biz_id = i.id
  AND NOT EXISTS (SELECT 1 FROM stocktakings s WHERE s.id = r.biz_id);

-- ---------------------------------------------------------------------------
-- 2) 冲正按 remark 拆来源
-- ---------------------------------------------------------------------------
-- 销售：'销售单作废回滚' / '单据修改冲正重出'（销售编辑用的正是这条文案）
UPDATE inventory_records
SET biz_type = 'reverse_sale'
WHERE biz_type = 'reverse'
  AND (remark LIKE '%销售单%' OR remark = '单据修改冲正重出');

-- 进货
UPDATE inventory_records
SET biz_type = 'reverse_purchase'
WHERE biz_type = 'reverse'
  AND remark LIKE '%进货单%';

-- 退货（注意顺序：'退货单修改冲正重出' / '作废退货回滚' 都不含「销售单」，安全）
UPDATE inventory_records
SET biz_type = 'reverse_return'
WHERE biz_type = 'reverse'
  AND remark LIKE '%退货%';

-- ---------------------------------------------------------------------------
-- 3) 回填自检：回填后仍「biz_id 指向不存在的单头」的行数（应为 0，仅打印）
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  orphan_sale int;
  orphan_return int;
  orphan_purchase int;
  orphan_stocktake int;
BEGIN
  SELECT count(*) INTO orphan_sale FROM inventory_records r
   WHERE r.biz_type = 'reverse_sale' AND r.biz_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM sales_orders o WHERE o.id = r.biz_id);
  SELECT count(*) INTO orphan_return FROM inventory_records r
   WHERE r.biz_type = 'reverse_return' AND r.biz_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM sale_return_orders t WHERE t.id = r.biz_id);
  SELECT count(*) INTO orphan_purchase FROM inventory_records r
   WHERE r.biz_type = 'reverse_purchase' AND r.biz_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM purchase_orders p WHERE p.id = r.biz_id);
  SELECT count(*) INTO orphan_stocktake FROM inventory_records r
   WHERE r.biz_type = 'stocktake' AND r.biz_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM stocktakings s WHERE s.id = r.biz_id);
  RAISE NOTICE '回填自检：孤儿销售冲正=% 退货冲正=% 进货冲正=% 盘点=%',
    orphan_sale, orphan_return, orphan_purchase, orphan_stocktake;
END $$;
