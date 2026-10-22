// 流水行 → 来源单据详情路由分派（2026-10-12；2026-10-22 审计补冲正三态）：
// 流水抽屉与流水列表页共用——单号链接按 bizType 跳对应单据详情整页；
// 无单据的动作（期初/调整/存量未分类冲正）返回 null（纯文本 —）。
// 冲正必须按来源分流：旧的裸 reverse 一律当销售单会把进货/退货冲正跳到无关的销售单。
export function recordLinkOf(row: { bizType: string; bizId: number | null }): string | null {
  if (row.bizId == null) return null;
  switch (row.bizType) {
    case 'sale_out':
    case 'reverse_sale':
      return `/sale/detail/${row.bizId}`;
    case 'sale_return':
    case 'reverse_return':
      return `/sale/return-detail/${row.bizId}`;
    case 'purchase_in':
    case 'reverse_purchase':
      // 进货域没有详情整页（列表页用抽屉查看），不做跳转，单号按纯文本展示
      return null;
    case 'stocktake':
      return `/inventory/stocktake/${row.bizId}`;
    default:
      // 存量裸 reverse：来源不可考（服务端已按 remark 反推单号；推不出即无链接）
      return null;
  }
}
