import type { Component } from 'vue';
import type { RouteKey } from './route-defs';

export type PageLoader = () => Promise<{ default: Component }>;

const placeholderPage: PageLoader = () => import('@/pages/Placeholder.vue');

export const pageModules = {
  Home: placeholderPage,
  StockList: placeholderPage,
  StockFlow: placeholderPage,
  SaleNew: placeholderPage,
  SaleList: placeholderPage,
  SaleReturn: placeholderPage,
  Product: placeholderPage,
  ProductBrand: () => import('@/pages/product/Brand.vue'),
  ProductUnit: placeholderPage,
  Customer: placeholderPage,
  SystemUser: placeholderPage,
  SystemAuditLog: placeholderPage,
} satisfies Record<RouteKey, PageLoader>;
