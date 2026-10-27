// ---------------------------------------------------------------------------
// 权限码（见需求文档 5.7 权限矩阵）
// 关键取舍：product.cost 守商品进货价的可见/可写；purchase.view/manage 仅管理员
// （进货金额即成本信息）；fund.view/manage 店员同权（录款人即知情者），fund.void 与
// fund.opening 仅管理员（作废收款影响客户余额；期初欠款建账敏感）。
// ---------------------------------------------------------------------------

export const PERMISSION_CODES = [
  'dashboard',
  'product.view',
  'product.manage',
  'product.cost',
  'customer.view',
  'customer.manage',
  'sale.pos',
  'sale.void',
  'purchase.view',
  'purchase.manage',
  'fund.view',
  'fund.manage',
  'fund.void',
  'fund.opening',
  'inventory.view',
  'inventory.stocktake',
  'inventory.adjust',
  'report.view',
  'system.user',
] as const;

export type PermissionCode = (typeof PERMISSION_CODES)[number];

/** 角色预置权限矩阵（seed 与鉴权共用）。
 *  product.cost 对店员开放：价格参考（开单单价格下拉的进货价档）本就需全员可见；
 *  权限机制保留——雇外人时摘码即收回"看进货价"授权。fund 店员同权（见上）。 */
export const ROLE_PERMISSIONS = {
  admin: PERMISSION_CODES,
  staff: [
    'dashboard',
    'product.view',
    'product.cost',
    'customer.view',
    'sale.pos',
    'fund.view',
    'fund.manage',
    'inventory.view',
    'inventory.stocktake',
    'report.view',
  ],
} as const satisfies Record<string, readonly PermissionCode[]>;

export type RoleKey = keyof typeof ROLE_PERMISSIONS;
