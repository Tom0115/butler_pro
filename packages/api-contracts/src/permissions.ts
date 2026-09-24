// ---------------------------------------------------------------------------
// 权限码（见需求文档 5.7 权限矩阵）
// ---------------------------------------------------------------------------

export const PERMISSION_CODES = [
  'dashboard',
  'product.view',
  'product.manage',
  'product.cost',
  'partner.view',
  'partner.manage',
  'purchase.view',
  'purchase.manage',
  'sale.pos',
  'sale.void',
  'inventory.view',
  'inventory.stocktake',
  'inventory.adjust',
  'fund.view',
  'fund.pay',
  'report.view',
  'report.profit',
  'system.user',
] as const;

export type PermissionCode = (typeof PERMISSION_CODES)[number];

/** 角色预置权限矩阵（seed 与鉴权共用）。
 *  cost/profit 2026-09-24 对店员开放：单人/家人使用场景下隐藏是空转防御，
 *  且价格参考（开单四档下拉）本就需要全员可见；权限机制保留——雇外人时
 *  摘掉这两个码即收回"看成本 + 零毛利开单"授权（机制弹性即此）。 */
export const ROLE_PERMISSIONS = {
  admin: PERMISSION_CODES,
  staff: [
    'dashboard',
    'product.view',
    'product.cost',
    'partner.view',
    'purchase.view',
    'purchase.manage',
    'sale.pos',
    'inventory.view',
    'inventory.stocktake',
    'fund.view',
    'report.view',
    'report.profit',
  ],
} as const satisfies Record<string, readonly PermissionCode[]>;

export type RoleKey = keyof typeof ROLE_PERMISSIONS;
