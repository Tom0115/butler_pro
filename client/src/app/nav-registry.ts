import { NAV_ACTION_IDS } from './nav-actions';
import {
  NAV_BADGE_TOKENS,
  type NavEntry,
  type NavPage,
  type NavSection,
} from './nav-types';
import { ROUTE_DEFS } from './route-defs';

export const NAV_ENTRIES: readonly NavEntry[] = [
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
];

export function assertNavRegistry(entries: readonly NavEntry[] = NAV_ENTRIES): void {
  const problems: string[] = [];
  const keys = new Set<string>();
  const liveRoutes = new Set<string>();

  const claim = (key: string, source: string) => {
    if (keys.has(key)) problems.push(`导航 key 重复: ${key}（${source}）`);
    keys.add(key);
  };

  const claimRoute = (route: string, where: string) => {
    claim(route, where);
    if (!Object.hasOwn(ROUTE_DEFS, route)) {
      problems.push(`未知路由: ${String(route)}（${where}）`);
    } else if (liveRoutes.has(route)) {
      problems.push(`路由重复挂载: ${route}（${where}）`);
    }
    liveRoutes.add(route);
  };

  const visitPage = (page: NavPage, where: string) => {
    claimRoute(page.route, where);
    if (page.quickAdd && !NAV_ACTION_IDS.includes(page.quickAdd)) {
      problems.push(`未知快捷操作: ${String(page.quickAdd)}（${where}）`);
    }
    if (page.badge && !NAV_BADGE_TOKENS.includes(page.badge)) {
      problems.push(`未知徽标 token: ${String(page.badge)}（${where}）`);
    }
  };

  const visitSection = (section: NavSection, entryKey: string) => {
    claim(section.key, `分区·${entryKey}`);
    if (!section.title) problems.push(`分区标题为空: ${section.key}（${entryKey}）`);
    if (section.pages.length === 0) problems.push(`分区页面为空: ${section.key}（${entryKey}）`);
    for (const page of section.pages) visitPage(page, `分区·${section.key}`);
  };

  for (const entry of entries) {
    claim(entry.key, `入口·${entry.label}`);
    if (!entry.label) problems.push(`入口 label 为空: ${entry.key}`);
    if (entry.kind === 'direct') {
      claimRoute(entry.route, `直达入口·${entry.key}`);
    } else if (entry.kind === 'leaf') {
      visitPage(entry.page, `入口·${entry.key}`);
    } else {
      if (entry.sections.length === 0) problems.push(`入口分区为空: ${entry.key}`);
      for (const section of entry.sections) visitSection(section, entry.key);
    }
  }

  for (const routeKey of Object.keys(ROUTE_DEFS)) {
    if (!liveRoutes.has(routeKey)) problems.push(`路由未挂载到导航: ${routeKey}`);
  }

  if (problems.length) {
    throw new Error(`[nav-registry] 断言失败：\n${problems.map((p) => `  - ${p}`).join('\n')}`);
  }
}
