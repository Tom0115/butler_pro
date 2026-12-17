import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createNavActionHandlers, type NavActionDeps } from './action-handlers';
import { NAV_ACTION_IDS, runNavAction } from './actions';
import { NON_NAV_ROUTE_DEFS } from '../route-defs.non-nav';

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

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
    assert.deepEqual(navigations, [NON_NAV_ROUTE_DEFS.ProductBrandEdit.path, { name: 'SaleNew' }]);
    runNavAction(handlers, 'product-create');
    runNavAction(handlers, 'customer-create');
    runNavAction(handlers, 'user-create');
    assert.deepEqual(notices, ['新增商品功能接入中', '新增客户功能接入中', '新增用户功能接入中']);
  });

  it('所有 handler 同步执行且返回 undefined', () => {
    const { handlers } = setup();
    for (const id of NAV_ACTION_IDS) {
      assert.equal(handlers[id](), undefined);
    }
  });

  it('handler 返回 thenable 时不抛出，rejection 转发给 onError', async () => {
    const errors: unknown[] = [];
    const handlers = createNavActionHandlers({
      navigate: (() => Promise.reject(new Error('boom'))) as unknown as NavActionDeps['navigate'],
      notify: () => undefined,
      onError: (error) => errors.push(error),
    });
    assert.doesNotThrow(() => runNavAction(handlers, 'sale-create'));
    await flush();
    assert.equal(errors.length, 1);
    assert.equal((errors[0] as Error).message, 'boom');
  });

  it('未提供 onError 时缺省走 console.error', async () => {
    const original = console.error;
    const calls: unknown[][] = [];
    console.error = (...args: unknown[]) => {
      calls.push(args);
    };
    try {
      const handlers = createNavActionHandlers({
        navigate: (() => Promise.reject(new Error('boom'))) as unknown as NavActionDeps['navigate'],
        notify: () => undefined,
      });
      runNavAction(handlers, 'sale-create');
      await flush();
    } finally {
      console.error = original;
    }
    assert.equal(calls.length, 1);
    assert.equal((calls[0][1] as Error).message, 'boom');
  });
});
