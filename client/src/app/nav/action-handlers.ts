import type { NavActionHandlers } from './actions';
import { NON_NAV_ROUTE_DEFS } from '../route-defs.non-nav';
import type { RouteKey } from '../route-defs';

export interface NavActionDeps {
  navigate: (target: string | { name: RouteKey }) => void;
  notify: (text: string) => void;
  onError?: (error: unknown) => void;
}

function defaultOnError(error: unknown): void {
  console.error('[nav-actions] 动作 handler 必须同步', error);
}

function ensureSync(handler: () => unknown, onError: (error: unknown) => void): () => void {
  return () => {
    const result = handler();
    if (result != null && typeof (result as PromiseLike<unknown>).then === 'function') {
      void Promise.resolve(result).catch(onError);
    }
  };
}

export function createNavActionHandlers(deps: NavActionDeps): NavActionHandlers {
  const report = deps.onError ?? defaultOnError;
  return {
    'product-create': ensureSync(() => deps.notify('新增商品功能接入中'), report),
    'brand-create': ensureSync(() => deps.navigate(NON_NAV_ROUTE_DEFS.ProductBrandEdit.path), report),
    'customer-create': ensureSync(() => deps.notify('新增客户功能接入中'), report),
    'sale-create': ensureSync(() => deps.navigate({ name: 'SaleNew' }), report),
    'user-create': ensureSync(() => deps.notify('新增用户功能接入中'), report),
  };
}
