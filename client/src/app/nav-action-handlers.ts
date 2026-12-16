import type { NavActionHandlers } from './nav-actions';
import { BRAND_EDIT_ROUTE, type RouteKey } from './route-defs';

export interface NavActionDeps {
  navigate: (target: string | { name: RouteKey }) => void;
  notify: (text: string) => void;
}

export function createNavActionHandlers(deps: NavActionDeps): NavActionHandlers {
  return {
    'product-create': () => deps.notify('新增商品功能接入中'),
    'brand-create': () => deps.navigate(BRAND_EDIT_ROUTE.path),
    'customer-create': () => deps.notify('新增客户功能接入中'),
    'sale-create': () => deps.navigate({ name: 'SaleNew' }),
    'user-create': () => deps.notify('新增用户功能接入中'),
  };
}
