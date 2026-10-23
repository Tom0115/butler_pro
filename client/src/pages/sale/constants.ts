/** 状态筛选项（2026-10-06 筛选定稿：页签退役改折叠区 select；两态 + 全部） */
export const SALES_STATUS_OPTIONS = [
  { key: 'all', label: '全部' },
  { key: 'completed', label: '已出库' },
  { key: 'cancelled', label: '已作废' },
] as const;
