import { INVENTORY_BIZ_TYPES, type InventoryBizType } from '@butler/api-contracts';

// 流水行 → 来源单据详情路由分派（2026-10-12；2026-10-22 审计补冲正三态）：
// 流水抽屉与流水列表页共用——单号链接按 bizType 跳对应单据详情整页；
// 无单据的动作（期初/调整）返回 null（纯文本 —）。
// 冲正必须按来源分流（reverse_sale/return/purchase 各跳各的单）。
export function recordLinkOf(row: { bizType: InventoryBizType; bizId: string | null }): string | null {
  if (row.bizId == null) return null;
  switch (row.bizType) {
    case INVENTORY_BIZ_TYPES.SALE_OUT:
    case INVENTORY_BIZ_TYPES.REVERSE_SALE:
      return `/sale/detail/${row.bizId}`;
    case INVENTORY_BIZ_TYPES.SALE_RETURN:
    case INVENTORY_BIZ_TYPES.REVERSE_RETURN:
      return `/sale/return-detail/${row.bizId}`;
    case INVENTORY_BIZ_TYPES.PURCHASE_IN:
    case INVENTORY_BIZ_TYPES.REVERSE_PURCHASE:
      // 进货域没有详情整页（列表页用抽屉查看），不做跳转，单号按纯文本展示
      return null;
    default:
      // 无单据可跳的动作（期初/调整等）不生成链接
      return null;
  }
}
