import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { createPinia, setActivePinia } from 'pinia';
import { nextTick } from 'vue';
import type { Router } from 'vue-router';
import { tabTitleOf, useTabbarStore, type TabRecord } from './index';
import { tabbarInternalOf } from './internal';
import { planCloseAll, planCloseOthers, planCloseTab, planRefresh, type ClosePlan } from './plan';
import { TABBAR_STORAGE_KEY, type TabbarStorage } from './persistence';
import type { RouteLocationNormalized } from 'vue-router';

function route(
  fullPath: string,
  name: string,
  meta: { title?: string; tabKey?: string; hideTab?: boolean; affix?: boolean } = {},
): RouteLocationNormalized {
  return { fullPath, name, matched: [{}], meta: { title: meta.title ?? name, ...meta } } as RouteLocationNormalized;
}

function memoryStorage(initial: Record<string, string> = {}): TabbarStorage & { dump(): Record<string, string> } {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
    dump: () => Object.fromEntries(map),
  };
}

const ROUTE_TABLE: Record<string, { name: string; meta: Record<string, unknown> }> = {
  '/home': { name: 'Home', meta: { title: '首页', affix: true } },
  '/product': { name: 'Product', meta: { title: '商品管理' } },
  '/customer': { name: 'Customer', meta: { title: '客户管理' } },
  '/stock/flow': { name: 'StockFlow', meta: { title: '库存流水' } },
  '/sale/new': { name: 'SaleNew', meta: { title: '销售开单', tabKey: 'sale-new' } },
};

function fakeRouter(currentFullPath = '/home'): Router {
  const current = route(
    currentFullPath,
    ROUTE_TABLE[currentFullPath]?.name ?? 'Home',
    (ROUTE_TABLE[currentFullPath]?.meta ?? {}) as RouteLocationNormalized['meta'],
  );
  return {
    resolve: (fullPath: string) => {
      const bare = fullPath.split('?')[0] ?? fullPath;
      const entry = ROUTE_TABLE[bare];
      const resolved = entry
        ? { fullPath, matched: [{}], name: entry.name, meta: { ...entry.meta } }
        : { fullPath: '/', matched: [], meta: {} };
      return resolved as unknown as ReturnType<Router['resolve']>;
    },
    currentRoute: { value: current },
  } as unknown as Router;
}

function readyClose(store: ReturnType<typeof useTabbarStore>, plan: ClosePlan) {
  assert.equal(plan.kind, 'ready');
  if (plan.kind !== 'ready') throw new Error('plan not ready');
  return tabbarInternalOf(store).close(plan);
}

describe('useTabbarStore', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  it('预置首页签：钉住不可关且占首位', () => {
    const store = useTabbarStore();
    assert.equal(store.tabs.length, 1);
    assert.equal(store.tabs[0]?.title, '首页');
    assert.equal(store.tabs[0]?.affix, true);
  });

  it('公共 store 不暴露关闭与刷新破坏性操作', () => {
    const store = useTabbarStore();
    assert.equal('closeTab' in store, false);
    assert.equal('closeOthers' in store, false);
    assert.equal('closeAll' in store, false);
    assert.equal('refresh' in store, false);
    assert.equal('beginRefresh' in store, false);
    assert.equal('restoreTabs' in store, false);
  });

  it('cachedNames 随 openTab 即时派生：单次建签即入缓存集合', () => {
    const store = useTabbarStore();
    store.openTab(route('/product', 'Product', { title: '商品管理' }));
    assert.deepEqual(store.cachedNames, ['Home', 'Product']);
    assert.equal(store.activeFullPath, '/product');
    assert.equal(store.isTabActive(store.tabs[1]!), true);
  });

  it('tabKey 归一：同键换 fullPath 原位替换不裂签且缓存名即时同步', () => {
    const store = useTabbarStore();
    store.openTab(route('/sale/new', 'SaleNew', { title: '销售开单', tabKey: 'sale-new' }));
    store.openTab(route('/sale/new?customer=1', 'SaleNew', { title: '销售开单', tabKey: 'sale-new' }));
    assert.equal(store.tabs.length, 2);
    assert.equal(store.tabs[1]?.fullPath, '/sale/new?customer=1');
    assert.deepEqual(store.cachedNames, ['Home', 'SaleNew']);
    assert.equal(store.isTabActive(store.tabs[1]!), true);
  });

  it('hideTab 路由激活跟随但不入签', () => {
    const store = useTabbarStore();
    store.openTab(route('/dev/panel', 'DevPanel', { hideTab: true }));
    assert.equal(store.tabs.length, 1);
    assert.equal(store.activeFullPath, '/dev/panel');
    assert.equal(store.activeIdentity, '/dev/panel');
  });

  it('关闭激活签返回 MRU 幸存签与实际销毁记录', () => {
    const store = useTabbarStore();
    store.openTab(route('/product', 'Product'));
    store.openTab(route('/customer', 'Customer'));
    store.openTab(route('/product', 'Product'));
    const internal = tabbarInternalOf(store);
    const plan = planCloseTab(internal.readContext(), '/product');
    const result = readyClose(store, plan);
    assert.equal(result.status, 'closed');
    assert.deepEqual(
      result.closed.map((t) => t.fullPath),
      ['/product'],
    );
    assert.equal(result.jumpTo?.fullPath, '/customer');
    assert.equal(store.tabs.length, 2);
  });

  it('关后台签激活不动且 jumpTo 为 null', () => {
    const store = useTabbarStore();
    store.openTab(route('/product', 'Product'));
    store.openTab(route('/customer', 'Customer'));
    const result = readyClose(store, planCloseTab(tabbarInternalOf(store).readContext(), '/product'));
    assert.equal(result.jumpTo, null);
    assert.equal(store.activeFullPath, '/customer');
  });

  it('首页签在计划层即判定不可关', () => {
    const store = useTabbarStore();
    assert.deepEqual(planCloseTab(tabbarInternalOf(store).readContext(), '/home'), { kind: 'unclosable' });
    assert.equal(store.tabs.length, 1);
  });

  it('计划事实失效时 store 拒绝提交且不改状态', () => {
    const store = useTabbarStore();
    store.openTab(route('/product', 'Product'));
    const internal = tabbarInternalOf(store);
    const plan = planCloseTab(internal.readContext(), '/product');
    assert.equal(plan.kind, 'ready');
    if (plan.kind !== 'ready') return;
    assert.equal(internal.close(plan).status, 'closed');
    const result = internal.close(plan);
    assert.equal(result.status, 'stale');
    assert.deepEqual(result.closed, []);
    assert.deepEqual(
      store.tabs.map((t) => t.fullPath),
      ['/home'],
    );
  });

  it('closeOthers 保留首页与目标签；激活被关返回目标签', () => {
    const store = useTabbarStore();
    store.openTab(route('/product', 'Product'));
    store.openTab(route('/customer', 'Customer'));
    store.openTab(route('/stock/flow', 'StockFlow'));
    const plan = planCloseOthers(tabbarInternalOf(store).readContext(), '/customer');
    const result = readyClose(store, plan);
    assert.deepEqual(
      store.tabs.map((t) => t.fullPath),
      ['/home', '/customer'],
    );
    assert.equal(result.jumpTo?.fullPath, '/customer');
    assert.deepEqual(
      result.closed.map((t) => t.fullPath),
      ['/product', '/stock/flow'],
    );
  });

  it('closeOthers 目标签不存在时计划层返回 missing', () => {
    const store = useTabbarStore();
    store.openTab(route('/product', 'Product'));
    assert.deepEqual(planCloseOthers(tabbarInternalOf(store).readContext(), '/ghost'), { kind: 'missing' });
  });

  it('closeAll 仅留首页；激活被关返回首页', () => {
    const store = useTabbarStore();
    store.openTab(route('/product', 'Product'));
    const plan = planCloseAll(tabbarInternalOf(store).readContext());
    const result = readyClose(store, plan);
    assert.deepEqual(
      store.tabs.map((t) => t.fullPath),
      ['/home'],
    );
    assert.equal(result.jumpTo?.fullPath, '/home');
    assert.deepEqual(store.cachedNames, ['Home']);
  });

  it('moveTab 换位且钉住签钉死首位区', () => {
    const store = useTabbarStore();
    store.openTab(route('/product', 'Product'));
    store.openTab(route('/customer', 'Customer'));
    store.moveTab(0, 2);
    assert.equal(store.tabs[0]?.fullPath, '/home');
    store.moveTab(1, 2);
    assert.deepEqual(
      store.tabs.map((t) => t.fullPath),
      ['/home', '/customer', '/product'],
    );
  });

  it('restoreTabs 回插已关闭记录且激活恢复一致', () => {
    const store = useTabbarStore();
    store.openTab(route('/product', 'Product'));
    const internal = tabbarInternalOf(store);
    const plan = planCloseTab(internal.readContext(), '/product');
    const execution = readyClose(store, plan);
    assert.equal(execution.status, 'closed');
    assert.deepEqual(
      store.tabs.map((t) => t.fullPath),
      ['/home'],
    );
    internal.restoreTabs(execution.closed);
    assert.deepEqual(
      store.tabs.map((t) => t.fullPath),
      ['/home', '/product'],
    );
    assert.equal(store.isTabActive(store.tabs[1]!), true);
    assert.equal(store.activeFullPath, '/product');
  });

  it('刷新状态按身份单源：占位、独占缓存摘除与恢复', async () => {
    const store = useTabbarStore();
    const internal = tabbarInternalOf(store);
    store.openTab(route('/product', 'Product'));
    const plan = planRefresh(internal.readContext(), '/product');
    assert.equal(plan.kind, 'ready');
    if (plan.kind !== 'ready') return;
    const claim = internal.beginRefresh(plan.identity);
    assert.notEqual(claim, null);
    if (!claim) return;
    assert.equal(internal.beginRefresh(plan.identity), null);
    assert.equal(store.isRefreshing('/product'), true);
    assert.deepEqual(store.cachedNames, ['Home', 'Product']);
    const reloading = claim.commit(plan);
    assert.deepEqual(store.cachedNames, ['Home']);
    assert.equal(await reloading, 'reloaded');
    assert.deepEqual(store.cachedNames, ['Home', 'Product']);
    claim.cancel();
    assert.equal(store.isRefreshing('/product'), false);
    assert.equal(store.renderKeyOf(route('/product', 'Product')), '/product:1');
    assert.equal(store.renderKeyOf(route('/home', 'Home', { affix: true })), '/home:0');
  });

  it('共享缓存名的页签刷新时不摘除 include', async () => {
    const store = useTabbarStore();
    const internal = tabbarInternalOf(store);
    store.openTab(route('/product', 'Product'));
    store.openTab(route('/product?page=2', 'Product'));
    const plan = planRefresh(internal.readContext(), '/product');
    assert.equal(plan.kind, 'ready');
    if (plan.kind !== 'ready') return;
    const claim = internal.beginRefresh(plan.identity);
    assert.notEqual(claim, null);
    if (!claim) return;
    const reloading = claim.commit(plan);
    assert.deepEqual(store.cachedNames, ['Home', 'Product']);
    assert.equal(await reloading, 'reloaded');
    assert.equal(store.renderKeyOf(route('/product', 'Product')), '/product:1');
  });

  it('刷新目标已关闭时 commit 返回 missing 且不推进渲染键', async () => {
    const store = useTabbarStore();
    const internal = tabbarInternalOf(store);
    store.openTab(route('/product', 'Product'));
    const plan = planRefresh(internal.readContext(), '/product');
    assert.equal(plan.kind, 'ready');
    if (plan.kind !== 'ready') return;
    const closePlan = planCloseTab(internal.readContext(), '/product');
    assert.equal(closePlan.kind, 'ready');
    if (closePlan.kind !== 'ready') return;
    assert.equal(internal.close(closePlan).status, 'closed');
    const claim = internal.beginRefresh(plan.identity);
    assert.notEqual(claim, null);
    if (!claim) return;
    assert.equal(await claim.commit(plan), 'missing');
    assert.equal(store.renderKeyOf(route('/product', 'Product')), '/product:0');
    assert.equal(store.isRefreshing('/product'), false);
  });

  it('归一签渲染键按身份寻址：换参后 tick 跟随身份', async () => {
    const store = useTabbarStore();
    const internal = tabbarInternalOf(store);
    store.openTab(route('/sale/new', 'SaleNew', { title: '销售开单', tabKey: 'sale-new' }));
    const plan = planRefresh(internal.readContext(), 'sale-new');
    assert.equal(plan.kind, 'ready');
    if (plan.kind !== 'ready') return;
    const claim = internal.beginRefresh(plan.identity);
    assert.notEqual(claim, null);
    if (!claim) return;
    store.openTab(route('/sale/new?customer=1', 'SaleNew', { title: '销售开单', tabKey: 'sale-new' }));
    assert.equal(await claim.commit(plan), 'stale');
    assert.equal(store.renderKeyOf(route('/sale/new?customer=1', 'SaleNew', { tabKey: 'sale-new' })), 'sale-new:0');
  });

  it('init 水合持久化签并过校正，死签丢弃、当前路由补签', () => {
    const storage = memoryStorage({
      [TABBAR_STORAGE_KEY]: JSON.stringify({
        v: 1,
        tabs: [
          { fullPath: '/home', cacheName: 'Home', title: '首页', affix: true },
          { fullPath: '/ghost/gone', cacheName: 'Ghost', title: '死签', affix: false },
          { fullPath: '/product', cacheName: 'ProductOld', title: '旧名', affix: false },
        ],
      }),
    });
    const store = useTabbarStore();
    store.init(fakeRouter('/product'), storage);
    assert.deepEqual(
      store.tabs.map((t) => t.fullPath),
      ['/home', '/product'],
    );
    assert.equal(store.tabs[1]?.cacheName, 'Product');
    assert.equal(store.tabs[1]?.title, '商品管理');
    assert.equal(store.activeFullPath, '/product');
  });

  it('init 遇 START_LOCATION（matched 为空）不写激活态，等 afterEach 补签', () => {
    const storage = memoryStorage({
      [TABBAR_STORAGE_KEY]: JSON.stringify({
        v: 1,
        tabs: [
          { fullPath: '/home', cacheName: 'Home', title: '首页', affix: true },
          { fullPath: '/product', cacheName: 'Product', title: '商品管理', affix: false },
        ],
      }),
    });
    const coldRouter = fakeRouter('/home');
    const coldRoute = coldRouter.currentRoute.value as { fullPath: string; matched: unknown[] };
    coldRoute.fullPath = '/';
    coldRoute.matched = [];
    const store = useTabbarStore();
    store.init(coldRouter, storage);
    assert.equal(store.activeFullPath, '/home');
    assert.deepEqual(
      store.tabs.map((t) => t.fullPath),
      ['/home', '/product'],
    );
  });

  it('init 后页签变更落盘', async () => {
    const storage = memoryStorage();
    const store = useTabbarStore();
    store.init(fakeRouter('/home'), storage);
    store.openTab(route('/product', 'Product', { title: '商品管理' }));
    await nextTick();
    const saved = JSON.parse(storage.dump()[TABBAR_STORAGE_KEY] ?? '') as { tabs: Array<{ fullPath: string }> };
    assert.deepEqual(
      saved.tabs.map((t) => t.fullPath),
      ['/home', '/product'],
    );
  });

  it('init 幂等且无 storage 不炸', () => {
    const store = useTabbarStore();
    store.init(fakeRouter('/home'), null);
    store.init(fakeRouter('/home'), memoryStorage());
    assert.equal(store.tabs.length, 1);
  });

  it('setTabEntity 写入实体标识且落盘，title 保持基名由展示层组合', async () => {
    const storage = memoryStorage();
    const store = useTabbarStore();
    store.init(fakeRouter('/product/brand/edit?id=1'), storage);
    store.openTab(route('/product/brand/edit?id=1', 'ProductBrandEdit', { title: '品牌编辑', tabKey: 'ProductBrandEdit' }));
    store.setTabEntity(
      route('/product/brand/edit?id=1', 'ProductBrandEdit', { title: '品牌编辑', tabKey: 'ProductBrandEdit' }),
      '华为',
    );
    assert.equal(store.tabs.at(-1)?.entity, '华为');
    assert.equal(store.tabs.at(-1)?.title, '品牌编辑');
    assert.equal(tabTitleOf(store.tabs.at(-1) as TabRecord), '品牌编辑 · 华为');
    await nextTick();
    const saved = JSON.parse(storage.dump()[TABBAR_STORAGE_KEY] ?? '') as {
      tabs: Array<{ fullPath: string; entity?: string }>;
    };
    assert.equal(saved.tabs.find((t) => t.fullPath === '/product/brand/edit?id=1')?.entity, '华为');
  });

  it('setTabEntity 缺签与置空为安全 no-op', () => {
    const store = useTabbarStore();
    store.setTabEntity(route('/ghost', 'Ghost'), 'X');
    store.openTab(route('/product', 'Product', { title: '商品管理' }));
    store.setTabEntity(route('/product', 'Product'), null);
    assert.equal(store.tabs.at(-1)?.entity, undefined);
  });

  it('同 tabKey 换签后实体不串签', () => {
    const store = useTabbarStore();
    store.openTab(route('/product/brand/edit?id=1', 'ProductBrandEdit', { title: '品牌编辑', tabKey: 'ProductBrandEdit' }));
    store.setTabEntity(
      route('/product/brand/edit?id=1', 'ProductBrandEdit', { title: '品牌编辑', tabKey: 'ProductBrandEdit' }),
      '华为',
    );
    store.openTab(route('/product/brand/edit', 'ProductBrandEdit', { title: '品牌编辑', tabKey: 'ProductBrandEdit' }));
    assert.equal(store.tabs.at(-1)?.entity, undefined);
    assert.equal(store.tabs.at(-1)?.fullPath, '/product/brand/edit');
  });
});
