import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  isNavActionId,
  NAV_ACTION_IDS,
  runNavAction,
  type NavActionHandler,
  type NavActionHandlers,
  type NavActionId,
} from './nav-actions';

describe('runNavAction', () => {
  it('token 列表唯一且类型守卫有效', () => {
    assert.equal(new Set(NAV_ACTION_IDS).size, NAV_ACTION_IDS.length);
    assert.equal(isNavActionId('sale-create'), true);
    assert.equal(isNavActionId('not-an-action'), false);
    assert.equal(isNavActionId(1), false);
  });

  it('按 token 调用对应 handler', () => {
    const calls: string[] = [];
    const make = (id: NavActionId): NavActionHandler => () => {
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

  it('拒绝异步 handler（明确同步契约）', () => {
    const asyncHandler = (async () => undefined) as unknown as NavActionHandler;
    const handlers = { ...({} as NavActionHandlers), 'sale-create': asyncHandler } as NavActionHandlers;
    assert.throws(() => runNavAction(handlers, 'sale-create'), /必须同步/);
  });
});
