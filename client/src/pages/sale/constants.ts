import type { SalesOrderStatus } from '@butler/api-contracts';

/** 销售单状态标签类型（naive NTag type：completed 绿 / cancelled 灰；pending 死值仅兜底）
 *  2026-09-28 两态化：开单即出库，无草稿态 */
export const SALES_STATUS_COLOR: Record<SalesOrderStatus, 'warning' | 'success' | 'default'> = {
  pending: 'warning',
  completed: 'success',
  cancelled: 'default',
};

/** 状态筛选项（2026-10-06 筛选定稿：页签退役改折叠区 select；两态 + 全部） */
export const SALES_STATUS_OPTIONS = [
  { key: 'all', label: '全部' },
  { key: 'completed', label: '已出库' },
  { key: 'cancelled', label: '已作废' },
] as const;
