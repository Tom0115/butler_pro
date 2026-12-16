import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { createPinia, setActivePinia } from 'pinia';
import { nextTick } from 'vue';
import type { Router } from 'vue-router';
import { tabTitleOf, useTabbarStore, type TabRecord } from './index';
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

  it('cachedNames 随 openTab 即时派生：单次建签即入缓存集合', () => {
    const store = useTabbarStore();
    store.openTab(route('/product', 'Product', { title: '商品管理' }));
    assert.deepEqual(store.cachedNames, ['Home', 'Product']);
    assert.equal(store.activeFullPath, '/product');
  });

  it('tabKey 归一：同键换 fullPath 原位替换不裂签且缓存名即时同步', () => {
    const store = useTabbarStore();
    store.openTab(route('/sale/new', 'SaleNew', { title: '销售开单', tabKey: 'sale-new' }));
    store.openTab(route('/sale/new?customer=1', 'SaleNew', { title: '销售开单', tabKey: 'sale-new' }));
    assert.equal(store.tabs.length, 2);
    assert.equal(store.tabs[1]?.fullPath, '/sale/new?customer=1');
    assert.deepEqual(store.cachedNames, ['Home', 'SaleNew']);
  });

  it('hideTab 路由激活跟随但不入签', () => {
    const store = useTabbarStore();
    store.openTab(route('/dev/panel', 'DevPanel', { hideTab: true }));
    assert.equal(store.tabs.length, 1);
    assert.equal(store.activeFullPath, '/dev/panel');
  });

  it('关闭激活签返回 MRU 幸存签', () => {
    const store = useTabbarStore();
    store.openTab(route('/product', 'Product'));
    store.openTab(route('/customer', 'Customer'));
    store.openTab(route('/product', 'Product'));
    const next = store.closeTab('/product');
    assert.equal(next?.fullPath, '/customer');
    assert.equal(store.tabs.length, 2);
  });

  it('关后台签激活不动且返回 null', () => {
    const store = useTabbarStore();
    store.openTab(route('/product', 'Product'));
    store.openTab(route('/customer', 'Customer'));
    assert.equal(store.closeTab('/product'), null);
    assert.equal(store.activeFullPath, '/customer');
  });

  it('首页签不可关', () => {
    const store = useTabbarStore();
    assert.equal(store.closeTab('/home'), null);
    assert.equal(store.tabs.length, 1);
  });

  it('closeOthers 保留首页与目标签；激活被关返回目标签', () => {
    const store = useTabbarStore();
    store.openTab(route('/product', 'Product'));
    store.openTab(route('/customer', 'Customer'));
    store.openTab(route('/stock/flow', 'StockFlow'));
    const next = store.closeOthers('/customer');
    assert.deepEqual(
      store.tabs.map((t) => t.fullPath),
      ['/home', '/customer'],
    );
    assert.equal(next?.fullPath, '/customer');
  });

  it('closeOthers 激活签幸存时返回 null', () => {
    const store = useTabbarStore();
    store.openTab(route('/product', 'Product'));
    store.openTab(route('/customer', 'Customer'));
    assert.equal(store.closeOthers('/customer'), null);
  });

  it('closeOthers 目标签不存在时不动任何签', () => {
    const store = useTabbarStore();
    store.openTab(route('/product', 'Product'));
    store.openTab(route('/customer', 'Customer'));
    assert.equal(store.closeOthers('/ghost'), null);
    assert.deepEqual(
      store.tabs.map((t) => t.fullPath),
      ['/home', '/product', '/customer'],
    );
  });

  it('closeAll 仅留首页；激活被关返回首页', () => {
    const store = useTabbarStore();
    store.openTab(route('/product', 'Product'));
    const next = store.closeAll();
    assert.deepEqual(
      store.tabs.map((t) => t.fullPath),
      ['/home'],
    );
    assert.equal(next?.fullPath, '/home');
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

  it('refresh 只推进目标签的渲染键并短暂摘除共享缓存名', async () => {
    const store = useTabbarStore();
    store.openTab(route('/product', 'Product'));
    await store.refresh('/product');
    assert.equal(store.refreshTickFor('/product'), 1);
    assert.equal(store.refreshTickFor('/home'), 0);
    assert.deepEqual(store.cachedNames, ['Home', 'Product']);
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
    store.setTabEntity('/product/brand/edit?id=1', '华为');
    assert.equal(store.tabs.at(-1)?.entity, '华为');
    assert.equal(store.tabs.at(-1)?.title, '品牌编辑');
    assert.equal(tabTitleOf(store.tabs.at(-1) as TabRecord), '品牌编辑 · 华为');
    await nextTick();
    const saved = JSON.parse(storage.dump()[TABBAR_STORAGE_KEY] ?? '') as { tabs: Array<{ fullPath: string; entity?: string }> };
    assert.equal(saved.tabs.find((t) => t.fullPath === '/product/brand/edit?id=1')?.entity, '华为');
  });

  it('setTabEntity 缺签与置空为安全 no-op', () => {
    const store = useTabbarStore();
    store.setTabEntity('/ghost', 'X');
    store.openTab(route('/product', 'Product', { title: '商品管理' }));
    store.setTabEntity('/product', null);
    assert.equal(store.tabs.at(-1)?.entity, undefined);
  });

  it('同 tabKey 换签后实体不串签', () => {
    const store = useTabbarStore();
    store.openTab(route('/product/brand/edit?id=1', 'ProductBrandEdit', { title: '品牌编辑', tabKey: 'ProductBrandEdit' }));
    store.setTabEntity('/product/brand/edit?id=1', '华为');
    store.openTab(route('/product/brand/edit', 'ProductBrandEdit', { title: '品牌编辑', tabKey: 'ProductBrandEdit' }));
    assert.equal(store.tabs.at(-1)?.entity, undefined);
    assert.equal(store.tabs.at(-1)?.fullPath, '/product/brand/edit');
  });
});
