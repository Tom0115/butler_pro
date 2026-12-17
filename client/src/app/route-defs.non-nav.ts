export const NON_NAV_ROUTE_DEFS = {
  ProductBrandEdit: {
    path: '/product/brand/edit',
    title: '品牌编辑',
    tabKey: 'ProductBrandEdit',
  },
} as const;

export type NonNavRouteKey = keyof typeof NON_NAV_ROUTE_DEFS;
