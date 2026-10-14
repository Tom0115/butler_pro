// ---------------------------------------------------------------------------
// 权限码（见需求文档 5.7 权限矩阵）
// 2026-10-04 精简：删采购/资金域与成本毛利报表（fund.view/pay、report.profit 三码随域
// 退役）；product.cost 保留——继续守商品进货价的可见与可写。
// 2026-10-13 采购域最小回归：purchase.view/manage 两码回归（进货单开单/编辑/作废/查看，
// 仅管理员——进货金额即成本信息，店员默认不开放）。
// ---------------------------------------------------------------------------

export const PERMISSION_CODES = [
  'dashboard',
  'product.view',
  'product.manage',
  'product.cost',
  'partner.view',
  'partner.manage',
  'sale.pos',
  'sale.void',
  'purchase.view',
  'purchase.manage',
  'inventory.view',
  'inventory.stocktake',
  'inventory.adjust',
  'report.view',
  'system.user',
] as const;

export type PermissionCode = (typeof PERMISSION_CODES)[number];

/** 角色预置权限矩阵（seed 与鉴权共用）。
 *  cost 2026-09-24 对店员开放：单人/家人使用场景下隐藏是空转防御，且价格参考
 *  （开单单价格下拉的进货价档）本就需要全员可见；权限机制保留——雇外人时
 *  摘掉这个码即收回"看进货价"授权（机制弹性即此）。 */
export const ROLE_PERMISSIONS = {
  admin: PERMISSION_CODES,
  staff: [
    'dashboard',
    'product.view',
    'product.cost',
    'partner.view',
    'sale.pos',
    'inventory.view',
    'inventory.stocktake',
    'report.view',
  ],
} as const satisfies Record<string, readonly PermissionCode[]>;

export type RoleKey = keyof typeof ROLE_PERMISSIONS;
