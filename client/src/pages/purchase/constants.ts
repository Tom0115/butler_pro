import type { PurchaseOrderStatus } from '@butler/api-contracts';

/** 采购单状态标签类型（naive NTag type：在途蓝 / 部分橙 / 已入库绿 / 已取消灰） */
export const PURCHASE_STATUS_COLOR: Record<
  PurchaseOrderStatus,
  'info' | 'warning' | 'success' | 'default'
> = {
  in_transit: 'info',
  partial: 'warning',
  completed: 'success',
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

/** 契约层 antd 风格色名 → NTag type（付款状态标签用） */
export function paymentTagType(
  name: string | undefined,
): 'success' | 'warning' | 'error' | 'info' | 'default' {
  switch (name) {
    case 'green':
      return 'success';
    case 'orange':
      return 'warning';
    case 'red':
      return 'error';
    case 'blue':
      return 'info';
    default:
      return 'default';
  }
}
