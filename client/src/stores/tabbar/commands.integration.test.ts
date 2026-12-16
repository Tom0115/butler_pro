import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { createPinia, setActivePinia } from 'pinia';
import { createTabbarCommands } from './commands';
import { useTabbarStore } from './index';
import { tabbarInternalOf } from './internal';
import type { TabDiscardTarget, TabRouteInput } from './model';

function route(
  fullPath: string,
  name: string,
  meta: TabRouteInput['meta'] = {},
): TabRouteInput {
  return { fullPath, name, matched: [{}], meta: { title: meta.title ?? name, ...meta } };
}

function setup(options: { confirm?: boolean; navigate?: boolean } = {}) {
  const store = useTabbarStore();
  const events: string[] = [];
  const released: string[][] = [];
  const confirmed: (readonly TabDiscardTarget[])[] = [];
  const commands = createTabbarCommands({
    store: tabbarInternalOf(store),
    navigate: async (fullPath) => {
      events.push(`navigate:${fullPath}`);
      return options.navigate ?? true;
    },
    confirmDiscard: async (targets) => {
      events.push('confirm');
      confirmed.push(targets);
      return options.confirm ?? true;
    },
    releaseGuards: (identities) => {
      events.push(`release:${identities.join(',')}`);
      released.push([...identities]);
    },
  });
  return { store, commands, events, released, confirmed };
}

describe('commands with real store', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  it('关闭激活签按 MRU 返回幸存签，并按实际销毁记录释放守卫', async () => {
    const { store, commands, events, released } = setup();
    store.openTab(route('/product', 'Product'));
    store.openTab(route('/customer', 'Customer'));
    store.openTab(route('/product', 'Product'));
    const result = await commands.closeTab('/product');
    assert.equal(result.ok, true);
    assert.deepEqual(
      result.closed.map((tab) => tab.fullPath),
      ['/product'],
    );
    assert.deepEqual(released, [['/product']]);
    assert.deepEqual(events, ['confirm', 'release:/product', 'navigate:/customer']);
    assert.deepEqual(
      store.tabs.map((tab) => tab.fullPath),
      ['/home', '/customer'],
    );
  });

  it('确认期间页签变化使批量关闭过期：不关闭已确认旧集合、不误关新签、不释放守卫', async () => {
    const store = useTabbarStore();
    let resolveConfirm!: (value: boolean) => void;
    const confirm = new Promise<boolean>((resolve) => {
      resolveConfirm = resolve;
    });
    const events: string[] = [];
    const commands = createTabbarCommands({
      store: tabbarInternalOf(store),
      navigate: async (fullPath) => {
        events.push(`navigate:${fullPath}`);
        return true;
      },
      confirmDiscard: (targets) => {
        events.push(`confirm:${targets.map((target) => target.identity).join(',')}`);
        return confirm;
      },
      releaseGuards: (identities) => events.push(`release:${identities.join(',')}`),
    });
    store.openTab(route('/product', 'Product'));
    store.openTab(route('/customer', 'Customer'));
    const pending = commands.closeAll();
    assert.deepEqual(events, ['confirm:/product,/customer']);
    store.openTab(route('/stock/flow', 'StockFlow'));
    resolveConfirm(true);
    const result = await pending;
    assert.deepEqual(result, { ok: false, reason: 'stale', closed: [] });
    assert.deepEqual(events, ['confirm:/product,/customer']);
    assert.deepEqual(
      store.tabs.map((tab) => tab.fullPath),
      ['/home', '/product', '/customer', '/stock/flow'],
    );
  });

  it('closeOthers 在确认期间目标被替换时拒绝执行且不动状态', async () => {
    const store = useTabbarStore();
    let resolveConfirm!: (value: boolean) => void;
    const confirm = new Promise<boolean>((resolve) => {
      resolveConfirm = resolve;
    });
    const commands = createTabbarCommands({
      store: tabbarInternalOf(store),
      navigate: async () => true,
      confirmDiscard: () => confirm,
      releaseGuards: () => {
        throw new Error('must not release');
      },
    });
    store.openTab(route('/sale/new', 'SaleNew', { title: '销售开单', tabKey: 'sale-new' }));
    store.openTab(route('/product', 'Product'));
    const pending = commands.closeOthers('sale-new');
    store.openTab(route('/sale/new?customer=1', 'SaleNew', { title: '销售开单', tabKey: 'sale-new' }));
    resolveConfirm(true);
    const result = await pending;
    assert.deepEqual(result, { ok: false, reason: 'stale', closed: [] });
    assert.deepEqual(
      store.tabs.map((tab) => tab.fullPath),
      ['/home', '/sale/new?customer=1', '/product'],
    );
  });

  it('关闭激活签导航失败时保留已关闭结果并回报 navigation-failed', async () => {
    const { store, commands, released } = setup({ navigate: false });
    store.openTab(route('/product', 'Product'));
    const result = await commands.closeTab('/product');
    assert.equal(result.ok, false);
    if (result.ok) return;
    assert.equal(result.reason, 'navigation-failed');
    assert.deepEqual(
      result.closed.map((tab) => tab.fullPath),
      ['/product'],
    );
    assert.deepEqual(released, [['/product']]);
    assert.deepEqual(
      store.tabs.map((tab) => tab.fullPath),
      ['/home'],
    );
  });

  it('刷新占位覆盖确认阶段，同一身份并发直接 busy，释放守卫发生在上一次渲染键推进之前', async () => {
    const store = useTabbarStore();
    let resolveConfirm!: (value: boolean) => void;
    const confirm = new Promise<boolean>((resolve) => {
      resolveConfirm = resolve;
    });
    const events: string[] = [];
    const commands = createTabbarCommands({
      store: tabbarInternalOf(store),
      navigate: async () => true,
      confirmDiscard: (targets) => {
        events.push(`confirm:${targets.map((target) => target.identity).join(',')}`);
        return confirm;
      },
      releaseGuards: (identities) => {
        events.push(`release:${identities.join(',')}:tick=${store.refreshTickFor('/product')}`);
      },
    });
    store.openTab(route('/product', 'Product'));
    const first = commands.refreshTab('/product');
    assert.equal(store.isRefreshing('/product'), true);
    assert.deepEqual(await commands.refreshTab('/product'), { ok: false, reason: 'busy', closed: [] });
    assert.equal(events.filter((event) => event.startsWith('confirm')).length, 1);
    resolveConfirm(true);
    assert.deepEqual(await first, { ok: true, closed: [] });
    assert.deepEqual(events, ['confirm:/product', 'release:/product:tick=0']);
    assert.equal(store.isRefreshing('/product'), false);
    assert.equal(store.refreshTickFor('/product'), 1);
    assert.deepEqual(store.cachedNames, ['Home', 'Product']);
  });

  it('取消刷新确认后解除占位且不释放守卫、不推进渲染键', async () => {
    const { store, commands, events, released } = setup({ confirm: false });
    store.openTab(route('/product', 'Product'));
    assert.deepEqual(await commands.refreshTab('/product'), { ok: false, reason: 'cancelled', closed: [] });
    assert.deepEqual(events, ['confirm']);
    assert.deepEqual(released, []);
    assert.equal(store.isRefreshing('/product'), false);
    assert.equal(store.refreshTickFor('/product'), 0);
  });

  it('归一签换参导致刷新计划过期时中止且不释放守卫', async () => {
    const store = useTabbarStore();
    let resolveConfirm!: (value: boolean) => void;
    const confirm = new Promise<boolean>((resolve) => {
      resolveConfirm = resolve;
    });
    const events: string[] = [];
    const commands = createTabbarCommands({
      store: tabbarInternalOf(store),
      navigate: async () => true,
      confirmDiscard: () => confirm,
      releaseGuards: (identities) => events.push(`release:${identities.join(',')}`),
    });
    store.openTab(route('/sale/new', 'SaleNew', { title: '销售开单', tabKey: 'sale-new' }));
    const pending = commands.refreshTab('sale-new');
    store.openTab(route('/sale/new?customer=1', 'SaleNew', { title: '销售开单', tabKey: 'sale-new' }));
    resolveConfirm(true);
    assert.deepEqual(await pending, { ok: false, reason: 'stale', closed: [] });
    assert.deepEqual(events, []);
    assert.equal(store.isRefreshing('sale-new'), false);
    assert.equal(store.refreshTickFor('/sale/new'), 0);
    assert.equal(store.refreshTickFor('/sale/new?customer=1'), 0);
  });
});
