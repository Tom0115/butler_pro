/** 状态筛选项（2026-10-06 筛选定稿：页签退役改折叠区 select；两态 + 全部） */
export const SALES_STATUS_OPTIONS = [
  { key: 'all', label: '全部' },
  { key: 'completed', label: '已出库' },
  { key: 'cancelled', label: '已作废' },
] as const;

/** 常用税率候选（%，价外税口径）：开单选候选下拉展示清单，非输入约束 */
export const TAX_PERCENT_OPTIONS = [13, 9, 6, 3, 1, 0] as const;
