import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { createPinia, setActivePinia } from 'pinia';
import type { RouteLocationNormalized } from 'vue-router';
import { useTabbarStore } from './tabbar';

function route(
  fullPath: string,
  name: string,
  meta: { title?: string; tabKey?: string; hideTab?: boolean } = {},
): RouteLocationNormalized {
  return { fullPath, name, meta: { title: meta.title ?? name, ...meta } } as RouteLocationNormalized;
}

describe('useTabbarStore', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  it('预置首页签：仪表盘不可关且占首位', () => {
    const store = useTabbarStore();
    assert.equal(store.tabs.length, 1);
    assert.equal(store.tabs[0]?.title, '仪表盘');
    assert.equal(store.tabs[0]?.closable, false);
  });

  it('openTab 建签、去重并同步激活路径', () => {
    const store = useTabbarStore();
    store.openTab(route('/product', 'Product', { title: '商品管理' }));
    store.openTab(route('/product', 'Product', { title: '商品管理' }));
    assert.equal(store.tabs.length, 2);
    assert.equal(store.tabs[1]?.title, '商品管理');
    assert.equal(store.activeFullPath, '/product');
    assert.deepEqual(store.cachedNames, ['Dashboard', 'Product']);
  });

  it('tabKey 归一：同键换 fullPath 原位替换不裂签', () => {
    const store = useTabbarStore();
    store.openTab(route('/sale/new', 'SaleNew', { title: '销售开单', tabKey: 'sale-new' }));
    store.openTab(
      route('/sale/new?customer=1', 'SaleNew', { title: '销售开单', tabKey: 'sale-new' }),
    );
    assert.equal(store.tabs.length, 2);
    assert.equal(store.tabs[1]?.fullPath, '/sale/new?customer=1');
    assert.equal(store.tabs[1]?.tabKey, 'sale-new');
  });

  it('关闭激活签回 MRU 最近访问的幸存签', () => {
    const store = useTabbarStore();
    store.openTab(route('/a', 'A'));
    store.openTab(route('/b', 'B'));
    store.openTab(route('/c', 'C'));
    store.openTab(route('/a', 'A'));
    const next = store.closeTab('/a');
    assert.equal(next?.fullPath, '/c');
    assert.equal(store.tabs.length, 3);
  });

  it('空访问序退化位置邻接：中签关右邻、末签关左邻', () => {
    const store = useTabbarStore();
    store.tabs = [
      { fullPath: '/dashboard', cacheName: 'Dashboard', title: '仪表盘', closable: false },
      { fullPath: '/x', cacheName: 'X', title: 'X', closable: true },
      { fullPath: '/y', cacheName: 'Y', title: 'Y', closable: true },
    ];
    store.activeFullPath = '/x';
    assert.equal(store.closeTab('/x')?.fullPath, '/y');
    store.activeFullPath = '/y';
    assert.equal(store.closeTab('/y')?.fullPath, '/dashboard');
  });

  it('关后台签激活不动且返回 null', () => {
    const store = useTabbarStore();
    store.openTab(route('/a', 'A'));
    store.openTab(route('/b', 'B'));
    assert.equal(store.closeTab('/a'), null);
    assert.equal(store.activeFullPath, '/b');
  });

  it('首页签不可关', () => {
    const store = useTabbarStore();
    assert.equal(store.closeTab('/dashboard'), null);
    assert.equal(store.tabs.length, 1);
  });

  it('closeOthers 保留首页与目标签', () => {
    const store = useTabbarStore();
    store.openTab(route('/a', 'A'));
    store.openTab(route('/b', 'B'));
    store.openTab(route('/c', 'C'));
    store.closeOthers('/b');
    assert.deepEqual(
      store.tabs.map((t) => t.fullPath),
      ['/dashboard', '/b'],
    );
  });

  it('closeAll 仅留首页', () => {
    const store = useTabbarStore();
    store.openTab(route('/a', 'A'));
    store.closeAll();
    assert.deepEqual(
      store.tabs.map((t) => t.fullPath),
      ['/dashboard'],
    );
    assert.deepEqual(store.cachedNames, ['Dashboard']);
  });

  it('moveTab 换位且首页钉死首位', () => {
    const store = useTabbarStore();
    store.openTab(route('/a', 'A'));
    store.openTab(route('/b', 'B'));
    store.moveTab(0, 2);
    assert.equal(store.tabs[0]?.fullPath, '/dashboard');
    store.moveTab(1, 2);
    assert.deepEqual(
      store.tabs.map((t) => t.fullPath),
      ['/dashboard', '/b', '/a'],
    );
  });
});
