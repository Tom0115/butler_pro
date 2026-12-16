import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { runNavAction, type NavActionHandlers, type NavActionId } from './nav-actions';

describe('runNavAction', () => {
  it('按 token 调用对应 handler', () => {
    const calls: string[] = [];
    const make = (id: NavActionId) => () => {
      calls.push(id);
    };
    const handlers: NavActionHandlers = {
      'product-create': make('product-create'),
      'brand-create': make('brand-create'),
      'customer-create': make('customer-create'),
      'sale-create': make('sale-create'),
      'user-create': make('user-create'),
    };
    runNavAction(handlers, 'brand-create');
    assert.deepEqual(calls, ['brand-create']);
  });

  it('缺失 handler 时抛错', () => {
    const handlers = {} as NavActionHandlers;
    assert.throws(() => runNavAction(handlers, 'sale-create'), /未注册动作/);
  });
});
