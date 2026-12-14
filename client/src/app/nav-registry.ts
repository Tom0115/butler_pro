import { BADGE_TOKENS, type BadgeToken } from '@/composables/use-nav-badges';
import { ICON_MARKUP, type IconKey } from './nav-icons.ts';
import type { RouteKey } from './route-keys.ts';

type NavSection = 'main' | 'footer';

export interface NavGroupDef {
  readonly key: string;
  readonly label?: string;
  readonly section: NavSection;
}

export interface LiveNavItem {
  readonly phase: 'live';
  readonly key: string;
  readonly group: string;
  readonly label: string;
  readonly route: RouteKey;
  readonly icon: IconKey;
  readonly badge?: BadgeToken;
}

export interface ReservedNavItem {
  readonly phase: 'reserved';
  readonly key: string;
  readonly group: string;
  readonly label: string;
}

export type NavItem = LiveNavItem | ReservedNavItem;

export const NAV_GROUPS: readonly NavGroupDef[] = [
  { key: 'operate', section: 'main' },
  { key: 'sale', label: '销售', section: 'main' },
  { key: 'archive', label: '档案', section: 'main' },
  { key: 'record', label: '记录', section: 'main' },
  { key: 'purchase', label: '采购', section: 'main' },
  { key: 'system', label: '系统', section: 'footer' },
] as const;

export const NAV_ITEMS: readonly NavItem[] = [
  { phase: 'live', key: 'dashboard', group: 'operate', label: '仪表盘', route: 'Dashboard', icon: 'home' },
  { phase: 'live', key: 'stock-list', group: 'operate', label: '实时库存', route: 'StockList', icon: 'package', badge: 'stock-alert' },
  { phase: 'live', key: 'sale-list', group: 'sale', label: '销售单列表', route: 'SaleList', icon: 'file-text' },
  { phase: 'live', key: 'sale-return', group: 'sale', label: '销售退货', route: 'SaleReturn', icon: 'return' },
  { phase: 'live', key: 'product', group: 'archive', label: '商品管理', route: 'Product', icon: 'tag' },
  { phase: 'live', key: 'product-brand', group: 'archive', label: '品牌管理', route: 'ProductBrand', icon: 'award' },
  { phase: 'live', key: 'product-unit', group: 'archive', label: '单位管理', route: 'ProductUnit', icon: 'ruler' },
  { phase: 'live', key: 'customer', group: 'archive', label: '客户管理', route: 'Customer', icon: 'users' },
  { phase: 'live', key: 'stock-flow', group: 'record', label: '出入库流水', route: 'StockFlow', icon: 'repeat' },
  { phase: 'reserved', key: 'purchase-supplier', group: 'purchase', label: '供应商管理' },
  { phase: 'reserved', key: 'purchase-order', group: 'purchase', label: '采购单' },
  { phase: 'reserved', key: 'purchase-return', group: 'purchase', label: '采购退货' },
  { phase: 'live', key: 'system-user', group: 'system', label: '用户管理', route: 'SystemUser', icon: 'user' },
  { phase: 'live', key: 'system-audit-log', group: 'system', label: '操作日志', route: 'SystemAuditLog', icon: 'list' },
] as const;

export function assertNavRegistry(): void {
  const problems: string[] = [];
  const groupKeys = new Set(NAV_GROUPS.map((g) => g.key));
  if (groupKeys.size !== NAV_GROUPS.length) {
    problems.push('NAV_GROUPS 存在重复 key');
  }
  const itemKeys = new Set<string>();
  const liveRoutes = new Set<string>();
  for (const item of NAV_ITEMS) {
    if (itemKeys.has(item.key)) {
      problems.push(`导航项 key 重复: ${item.key}`);
    }
    itemKeys.add(item.key);
    if (!groupKeys.has(item.group)) {
      problems.push(`导航项引用未定义组: ${item.group}`);
    }
    if (item.phase === 'live') {
      if (liveRoutes.has(item.route)) {
        problems.push(`路由被多个导航项使用: ${item.route}`);
      }
      liveRoutes.add(item.route);
      if (!(item.icon in ICON_MARKUP)) {
        problems.push(`导航项图标不在闭合集合内: ${item.icon}`);
      }
      if (item.badge && !BADGE_TOKENS.includes(item.badge)) {
        problems.push(`导航项 badge token 未登记: ${item.badge}`);
      }
    }
  }
  if (problems.length) {
    throw new Error(`[nav-registry] 注册表断言失败：\n${problems.map((p) => `  - ${p}`).join('\n')}`);
  }
}

assertNavRegistry();
