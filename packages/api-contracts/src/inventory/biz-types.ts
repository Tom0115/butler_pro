import { z } from 'zod';

// 库存流水的业务类型枚举单独成文件：它同时被盘点、报损报溢、实时库存、流水查询四条
// 路径引用，且是"库存 = Σ流水"这条恒等式的分类依据（多态外键 biz_id 靠它单值化，坑 90）。
// 放进任何单个子实体文件都会让其余三个反向依赖它。

export const INVENTORY_BIZ_TYPES = {
  INIT: 'init', // 期初
  PURCHASE_IN: 'purchase_in', // 采购入库（2026-10-13 采购域最小回归）
  SALE_OUT: 'sale_out', // 销售出库
  SALE_RETURN: 'sale_return', // 销售退回
  STOCKTAKE: 'stocktake', // 盘点
  ADJUST: 'adjust', // 调整（报损报溢/手动入库）
  REVERSE_SALE: 'reverse_sale', // 冲正·销售单（改单冲正重出 / 作废回滚）
  REVERSE_PURCHASE: 'reverse_purchase', // 冲正·进货单
  REVERSE_RETURN: 'reverse_return', // 冲正·退货单
  /** 历史存量 + 未分类兜底：不允许新写入（新代码一律用上面三个带来源的叶子值） */
  REVERSE: 'reverse', // 冲正（历史）
} as const;

export type InventoryBizType =
  (typeof INVENTORY_BIZ_TYPES)[keyof typeof INVENTORY_BIZ_TYPES];

/**
 * 受控枚举：库存流水业务类型的唯一 zod 校验源（筛选入参 + DTO 出参共用）。
 * 非法值在契约层直接 VALIDATION_FAILED，不再"静默返回空列表"；历史兜底值 reverse 保留在集合内。
 */
export const inventoryBizTypeSchema = z.enum([
  INVENTORY_BIZ_TYPES.INIT,
  INVENTORY_BIZ_TYPES.PURCHASE_IN,
  INVENTORY_BIZ_TYPES.SALE_OUT,
  INVENTORY_BIZ_TYPES.SALE_RETURN,
  INVENTORY_BIZ_TYPES.STOCKTAKE,
  INVENTORY_BIZ_TYPES.ADJUST,
  INVENTORY_BIZ_TYPES.REVERSE_SALE,
  INVENTORY_BIZ_TYPES.REVERSE_PURCHASE,
  INVENTORY_BIZ_TYPES.REVERSE_RETURN,
  INVENTORY_BIZ_TYPES.REVERSE,
]);

/** 库存流水类型中文名 */
export const INVENTORY_BIZ_TYPE_NAMES: Record<InventoryBizType, string> = {
  init: '期初',
  purchase_in: '采购入库',
  sale_out: '销售出库',
  sale_return: '销售退回',
  stocktake: '盘点',
  adjust: '调整',
  reverse_sale: '冲正·销售',
  reverse_purchase: '冲正·进货',
  reverse_return: '冲正·退货',
  reverse: '冲正',
};

/** 冲正类型集合：凡属之则「不影响净增」的业务（报表/统计按此判定） */
export const REVERSE_BIZ_TYPES: readonly InventoryBizType[] = [
  INVENTORY_BIZ_TYPES.REVERSE_SALE,
  INVENTORY_BIZ_TYPES.REVERSE_PURCHASE,
  INVENTORY_BIZ_TYPES.REVERSE_RETURN,
  INVENTORY_BIZ_TYPES.REVERSE,
];
