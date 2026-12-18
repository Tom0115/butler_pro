export const NON_NAV_ROUTE_DEFS = {
  ProductBrandEdit: {
    path: '/product/brand/edit',
    title: '品牌编辑',
    tabKey: 'ProductBrandEdit',
  },
  DevTableDemo: {
    path: '/dev/table',
    title: '表格组件演示',
    tabKey: 'DevTableDemo',
  },
} as const;

export type NonNavRouteKey = keyof typeof NON_NAV_ROUTE_DEFS;
