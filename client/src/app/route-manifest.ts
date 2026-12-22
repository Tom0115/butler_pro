import type { Component } from 'vue';

export type PageLoader = () => Promise<{ default: Component }>;

interface RouteDefBase {
  readonly path: string;
  readonly title: string;
  readonly component: PageLoader;
  readonly cacheName?: string;
}

export interface NavRouteDef extends RouteDefBase {
  readonly kind: 'nav';
  readonly affix?: boolean;
  readonly tabKey?: string;
}

export interface HiddenRouteDef extends RouteDefBase {
  readonly kind: 'hidden';
  readonly tabKey?: string;
  readonly hideTab?: boolean;
}

export type AppRouteDef = NavRouteDef | HiddenRouteDef;

const placeholderPage: PageLoader = () => import('@/pages/Placeholder.vue');

export const APP_ROUTES = {
  Home: {
    kind: 'nav',
    path: '/home',
    title: '首页',
    component: placeholderPage,
    affix: true,
  },
  StockList: {
    kind: 'nav',
    path: '/stock',
    title: '实时库存',
    component: placeholderPage,
  },
  StockFlow: {
    kind: 'nav',
    path: '/stock/flow',
    title: '出入库流水',
    component: placeholderPage,
  },
  SaleNew: {
    kind: 'nav',
    path: '/sale/new',
    title: '销售开单',
    component: placeholderPage,
  },
  SaleList: {
    kind: 'nav',
    path: '/sale/list',
    title: '销售单列表',
    component: placeholderPage,
  },
  SaleReturn: {
    kind: 'nav',
    path: '/sale/return',
    title: '销售退货',
    component: placeholderPage,
  },
  Product: {
    kind: 'nav',
    path: '/product',
    title: '商品管理',
    component: placeholderPage,
  },
  ProductBrand: {
    kind: 'nav',
    path: '/product/brand',
    title: '品牌管理',
    component: () => import('@/pages/product/Brand.vue'),
  },
  ProductUnit: {
    kind: 'nav',
    path: '/product/unit',
    title: '单位管理',
    component: placeholderPage,
  },
  Customer: {
    kind: 'nav',
    path: '/customer',
    title: '客户管理',
    component: placeholderPage,
  },
  SystemUser: {
    kind: 'nav',
    path: '/system/user',
    title: '用户管理',
    component: placeholderPage,
  },
  SystemAuditLog: {
    kind: 'nav',
    path: '/system/audit-log',
    title: '操作日志',
    component: placeholderPage,
  },
  ProductBrandEdit: {
    kind: 'hidden',
    path: '/product/brand/edit',
    title: '品牌编辑',
    component: () => import('@/pages/product/BrandEdit.vue'),
    tabKey: 'ProductBrandEdit',
  },
  DevTableDemo: {
    kind: 'hidden',
    path: '/dev/table',
    title: '表格组件演示',
    component: () => import('@/pages/dev/TableDemo.vue'),
    hideTab: true,
  },
} as const satisfies Record<string, AppRouteDef>;

export type AppRouteName = keyof typeof APP_ROUTES;

export type NavRouteName = {
  [K in AppRouteName]: (typeof APP_ROUTES)[K]['kind'] extends 'nav' ? K : never;
}[AppRouteName];

export type HiddenRouteName = Exclude<AppRouteName, NavRouteName>;

export const NAV_ROUTE_NAMES = (Object.keys(APP_ROUTES) as AppRouteName[]).filter(
  (name): name is NavRouteName => APP_ROUTES[name].kind === 'nav',
);

export const HOME_ROUTE_KEY = 'Home' as const satisfies NavRouteName;
