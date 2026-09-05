import type { PurchaseOrderStatus } from '@butler/api-contracts';

/** 采购单状态标签色 */
export const PURCHASE_STATUS_COLOR: Record<PurchaseOrderStatus, string> = {
  in_transit: 'blue',
  partial: 'orange',
  completed: 'green',
  cancelled: 'default',
};

/** 列表状态页签（3.2：在途/部分/已入库） */
export const PURCHASE_TAB_ITEMS = [
  { key: 'all', label: '全部' },
  { key: 'in_transit', label: '在途' },
  { key: 'partial', label: '部分入库' },
  { key: 'completed', label: '已入库' },
  { key: 'cancelled', label: '已取消' },
];
