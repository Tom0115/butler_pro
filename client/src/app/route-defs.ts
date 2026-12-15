export const ROUTE_DEFS = {
  Dashboard: { path: '/dashboard', title: '仪表盘' },
  StockList: { path: '/stock', title: '实时库存' },
  StockFlow: { path: '/stock/flow', title: '出入库流水' },
  SaleNew: { path: '/sale/new', title: '销售开单' },
  SaleList: { path: '/sale/list', title: '销售单列表' },
  SaleReturn: { path: '/sale/return', title: '销售退货' },
  Product: { path: '/product', title: '商品管理' },
  ProductBrand: { path: '/product/brand', title: '品牌管理' },
  ProductUnit: { path: '/product/unit', title: '单位管理' },
  Customer: { path: '/customer', title: '客户管理' },
  SystemUser: { path: '/system/user', title: '用户管理' },
  SystemAuditLog: { path: '/system/audit-log', title: '操作日志' },
} as const;

export type RouteKey = keyof typeof ROUTE_DEFS;

export const HOME_ROUTE_KEY: RouteKey = 'Dashboard';

export const BRAND_EDIT_ROUTE = {
  path: '/product/brand/edit',
  name: 'ProductBrandEdit',
  title: '品牌编辑',
  tabKey: 'ProductBrandEdit',
  activeNav: 'ProductBrand' as RouteKey,
} as const;
