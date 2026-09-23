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

/** 角色预置权限矩阵（seed 与鉴权共用） */
export const ROLE_PERMISSIONS = {
  admin: PERMISSION_CODES,
  staff: [
    'dashboard',
    'product.view',
    'partner.view',
    'purchase.view',
    'purchase.manage',
    'sale.pos',
    'inventory.view',
    'inventory.stocktake',
    'fund.view',
    'report.view',
  ],
} as const satisfies Record<string, readonly PermissionCode[]>;

export type RoleKey = keyof typeof ROLE_PERMISSIONS;
