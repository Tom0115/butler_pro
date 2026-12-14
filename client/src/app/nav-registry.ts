import type { IconName } from '../components/ui/app-icon/icons';
import { ROUTE_DEFS, type RouteKey } from './route-defs';

export type BadgeToken = 'stock-alert';

export interface NavLeafLive {
  phase: 'live';
  route: RouteKey;
  icon: IconName;
  badge?: BadgeToken;
}

export interface NavLeafReserved {
  phase: 'reserved';
  key: string;
  label: string;
  icon?: IconName;
}

export type NavLeaf = NavLeafLive | NavLeafReserved;

export interface NavChildLive {
  phase: 'live';
  route: RouteKey;
  badge?: BadgeToken;
}

export interface NavChildReserved {
  phase: 'reserved';
  key: string;
  label: string;
}

export type NavChild = NavChildLive | NavChildReserved;

export interface NavParent {
  key: string;
  label: string;
  icon: IconName;
  children: readonly NavChild[];
}

export type NavEntry = NavLeaf | NavParent;

export const NAV_ENTRIES: readonly NavEntry[] = [
  { phase: 'live', route: 'Dashboard', icon: 'home' },
  { phase: 'live', route: 'StockList', icon: 'package', badge: 'stock-alert' },
  {
    key: 'sale',
    label: '销售',
    icon: 'shopping-cart',
    children: [
      { phase: 'live', route: 'SaleList' },
      { phase: 'live', route: 'SaleReturn' },
    ],
  },
  {
    key: 'archive',
    label: '档案',
    icon: 'archive',
    children: [
      { phase: 'live', route: 'Product' },
      { phase: 'live', route: 'ProductBrand' },
      { phase: 'live', route: 'ProductUnit' },
      { phase: 'live', route: 'Customer' },
    ],
  },
  { phase: 'live', route: 'StockFlow', icon: 'repeat' },
  {
    key: 'purchase',
    label: '采购',
    icon: 'truck',
    children: [
      { phase: 'reserved', key: 'purchase-supplier', label: '供应商管理' },
      { phase: 'reserved', key: 'purchase-order', label: '采购单' },
      { phase: 'reserved', key: 'purchase-return', label: '采购退货' },
    ],
  },
  {
    key: 'system',
    label: '系统',
    icon: 'settings',
    children: [
      { phase: 'live', route: 'SystemUser' },
      { phase: 'live', route: 'SystemAuditLog' },
    ],
  },
];

export function assertNavRegistry(): void {
  const problems: string[] = [];
  const menuKeys = new Set<string>();
  const claim = (key: string, source: string) => {
    if (menuKeys.has(key)) {
      problems.push(`菜单 key 重复: ${key}（${source}）`);
    }
    menuKeys.add(key);
  };
  const checkRoute = (route: RouteKey, source: string) => {
    if (!(route in ROUTE_DEFS)) {
      problems.push(`live 条目路由不在事实表: ${route}（${source}）`);
    }
  };
  for (const entry of NAV_ENTRIES) {
    if ('children' in entry) {
      claim(entry.key, entry.label);
      if (entry.children.length === 0) {
        problems.push(`子菜单为空: ${entry.key}`);
      }
      for (const child of entry.children) {
        if (child.phase === 'live') {
          claim(child.route, entry.label);
          checkRoute(child.route, entry.label);
        } else {
          claim(child.key, entry.label);
        }
      }
    } else if (entry.phase === 'live') {
      claim(entry.route, '顶层');
      checkRoute(entry.route, '顶层');
    } else {
      claim(entry.key, entry.label);
    }
  }
  if (problems.length) {
    throw new Error(`[nav-registry] 断言失败：\n${problems.map((p) => `  - ${p}`).join('\n')}`);
  }
}
