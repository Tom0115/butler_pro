// 流水行 → 来源单据详情路由分派（2026-10-12）：流水抽屉与流水列表页共用——
// 单号链接按 bizType 跳对应单据详情整页；无单据的动作（期初/调整）返回 null（纯文本 —）
export function recordLinkOf(row: { bizType: string; bizId: number | null }): string | null {
  if (row.bizId == null) return null;
  switch (row.bizType) {
    case 'sale_out':
    case 'reverse':
      return `/sale/detail/${row.bizId}`;
    case 'sale_return':
      return `/sale/return-detail/${row.bizId}`;
    case 'stocktake':
      return `/inventory/stocktake/${row.bizId}`;
    default:
      return null;
  }
}
