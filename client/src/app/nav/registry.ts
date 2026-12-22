import { NAV_ROUTE_NAMES } from '../route-manifest';
import { validateNavRegistry } from './validation';
import { type NavEntry } from './types';

export const NAV_ENTRIES = [
  {
    kind: 'direct',
    key: 'home',
    label: '首页',
    icon: 'home',
    route: 'Home',
  },
  {
    kind: 'leaf',
    key: 'stock',
    label: '库存',
    icon: 'package',
    page: { route: 'StockList', badge: 'stock-alert' },
  },
  {
    kind: 'group',
    key: 'sale',
    label: '销售',
    icon: 'shopping-cart',
    sections: [
      {
        key: 'sale-biz',
        title: '销售业务',
        pages: [
          { route: 'SaleNew' },
          { route: 'SaleList', quickAdd: 'sale-create' },
          { route: 'SaleReturn' },
        ],
      },
    ],
  },
  {
    kind: 'group',
    key: 'archive',
    label: '档案',
    icon: 'archive',
    sections: [
      {
        key: 'archive-product',
        title: '商品档案',
        pages: [
          { route: 'Product', quickAdd: 'product-create' },
          { route: 'ProductBrand', quickAdd: 'brand-create' },
          { route: 'ProductUnit' },
        ],
      },
      {
        key: 'archive-customer',
        title: '客户档案',
        pages: [{ route: 'Customer', quickAdd: 'customer-create' }],
      },
    ],
  },
  {
    kind: 'leaf',
    key: 'flow',
    label: '流水',
    icon: 'repeat',
    page: { route: 'StockFlow' },
  },
  {
    kind: 'group',
    key: 'system',
    label: '系统',
    icon: 'settings',
    sections: [
      {
        key: 'system-account',
        title: '账号',
        pages: [{ route: 'SystemUser', quickAdd: 'user-create' }],
      },
      {
        key: 'system-audit',
        title: '审计',
        pages: [{ route: 'SystemAuditLog' }],
      },
    ],
  },
] as const satisfies readonly NavEntry[];

export function assertNavRegistry(
  entries: readonly NavEntry[] = NAV_ENTRIES,
  navRoutes: readonly string[] = NAV_ROUTE_NAMES,
): void {
  const problems = validateNavRegistry(entries, navRoutes);
  if (problems.length) {
    throw new Error(
      `[nav-registry] 断言失败：\n${problems.map((problem) => `  - ${problem.code}: ${problem.message}`).join('\n')}`,
    );
  }
}
