import type { SalesOrderStatus } from '@butler/api-contracts';

/** 销售单状态标签类型（naive NTag type：pending 橙 / completed 绿 / cancelled 灰） */
export const SALES_STATUS_COLOR: Record<SalesOrderStatus, 'warning' | 'success' | 'default'> = {
  pending: 'warning',
  completed: 'success',
  cancelled: 'default',
};

/** 列表状态页签（3.3：待出库/已出库/已作废） */
export const SALES_TAB_ITEMS = [
  { key: 'all', label: '全部' },
  { key: 'pending', label: '待出库' },
  { key: 'completed', label: '已出库' },
  { key: 'cancelled', label: '已作废' },
];
