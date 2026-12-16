import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createNavActionHandlers } from './nav-action-handlers';
import { NAV_ACTION_IDS, runNavAction } from './nav-actions';
import { BRAND_EDIT_ROUTE } from './route-defs';

describe('createNavActionHandlers', () => {
  function setup() {
    const navigations: Array<string | { name: string }> = [];
    const notices: string[] = [];
    const handlers = createNavActionHandlers({
      navigate: (target) => navigations.push(target),
      notify: (text) => notices.push(text),
    });
    return { handlers, navigations, notices };
  }

  it('五个 action token 全部有 handler', () => {
    const { handlers } = setup();
    for (const id of NAV_ACTION_IDS) {
      assert.equal(typeof handlers[id], 'function');
    }
  });

  it('已落地入口跳路由，未落地入口给提示', () => {
    const { handlers, navigations, notices } = setup();
    runNavAction(handlers, 'brand-create');
    runNavAction(handlers, 'sale-create');
    assert.deepEqual(navigations, [BRAND_EDIT_ROUTE.path, { name: 'SaleNew' }]);
    runNavAction(handlers, 'product-create');
    runNavAction(handlers, 'customer-create');
    runNavAction(handlers, 'user-create');
    assert.deepEqual(notices, ['新增商品功能接入中', '新增客户功能接入中', '新增用户功能接入中']);
  });
});
