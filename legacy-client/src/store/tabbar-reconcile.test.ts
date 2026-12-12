import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  cacheNameOf,
  reconcileTabRecords,
  type ResolvedTabRoute,
  type TabRecord,
} from './tabbar-reconcile.js';

/** 造一条"路由表里真实存在"的解析结果 */
function route(
  fullPath: string,
  meta: ResolvedTabRoute['meta'],
  name?: string,
): ResolvedTabRoute {
  return { fullPath, matched: [{ path: fullPath }], meta, ...(name ? { name } : {}) };
}

/** 造一条持久化水合出来的页签 */
function tab(fullPath: string, cacheName: string, title = cacheName, tabKey?: string): TabRecord {
  return { fullPath, cacheName, title, closable: true, ...(tabKey ? { tabKey } : {}) };
}

/** 路由表：改名后的一张最小表 */
const ROUTES: Record<string, ResolvedTabRoute> = {
  '/': route('/', { title: '首页' }, 'Dashboard'),
  '/customer': route('/customer', { title: '客户管理' }, 'CustomerList'),
  '/customer/create': route(
    '/customer/create',
    { title: '新增客户', cacheName: 'CustomerForm', tabKey: 'CustomerCreate' },
    'CustomerCreate',
  ),
  '/customer/edit/1': route(
    '/customer/edit/1',
    { title: '编辑客户', cacheName: 'CustomerForm', tabKey: 'CustomerEdit' },
    'CustomerEdit',
  ),
  '/customer/edit/2': route(
    '/customer/edit/2',
    { title: '编辑客户', cacheName: 'CustomerForm', tabKey: 'CustomerEdit' },
    'CustomerEdit',
  ),
  '/dev': route('/dev', { hideTab: true }, 'DevDemo'),
};

function resolve(fullPath: string): ResolvedTabRoute {
  const hit = ROUTES[fullPath];
  // catch-all 的等价物：没有命中链，且被重定向到 '/'
  return hit ?? { fullPath: '/', matched: [], meta: {} };
}

test('cacheNameOf：meta.cacheName 优先，缺省用路由 name，无名路由为空串', () => {
  assert.equal(cacheNameOf(route(ROUTES['/customer/create']!.fullPath, ROUTES['/customer/create']!.meta)), 'CustomerForm');
  assert.equal(cacheNameOf(route('/customer', { title: '客户管理' }, 'CustomerList')), 'CustomerList');
  assert.equal(cacheNameOf({ fullPath: '/x', matched: [], meta: {} }), '');
});

test('改名后的旧签：cacheName / title 按当前路由重算', () => {
  // 老签记的是改名前的组件名，路由表里已是 CustomerForm
  const { tabs, changed } = reconcileTabRecords(
    [tab('/', 'Dashboard', '首页'), tab('/customer/create', 'LegacyFormName', '新增客户', 'CustomerCreate')],
    resolve,
  );
  assert.equal(changed, true);
  assert.deepEqual(tabs[1], {
    fullPath: '/customer/create',
    cacheName: 'CustomerForm',
    title: '新增客户',
    closable: true,
    tabKey: 'CustomerCreate',
  });
});

test('路由表里没有的路径：弃签（catch-all 解析成 "/" 也算没有）', () => {
  const { tabs, changed } = reconcileTabRecords(
    [tab('/', 'Dashboard', '首页'), tab('/legacy/removed/list', 'CustomerList', '客户管理')],
    resolve,
  );
  assert.equal(changed, true);
  assert.deepEqual(
    tabs.map((t) => t.fullPath),
    ['/'],
  );
});

test('hideTab 路由不入签：水合出来的也清掉', () => {
  const { tabs, changed } = reconcileTabRecords([tab('/', 'Dashboard', '首页'), tab('/dev', 'DevDemo')], resolve);
  assert.equal(changed, true);
  assert.deepEqual(
    tabs.map((t) => t.fullPath),
    ['/'],
  );
});

test('同 tabKey 的重复签只留首条', () => {
  const { tabs, changed } = reconcileTabRecords(
    [tab('/', 'Dashboard', '首页'), tab('/customer/edit/1', 'CustomerForm', '编辑客户', 'CustomerEdit'), tab('/customer/edit/2', 'CustomerForm', '编辑客户', 'CustomerEdit')],
    resolve,
  );
  assert.equal(changed, true);
  assert.deepEqual(
    tabs.map((t) => t.fullPath),
    ['/', '/customer/edit/1'],
  );
});

test('同 fullPath 的重复签只留首条', () => {
  const { tabs, changed } = reconcileTabRecords(
    [tab('/', 'Dashboard', '首页'), tab('/customer', 'CustomerList', '客户管理'), tab('/customer', 'CustomerList', '客户管理')],
    resolve,
  );
  assert.equal(changed, true);
  assert.equal(tabs.filter((t) => t.fullPath === '/customer').length, 1);
});

test('旧签缺 tabKey：按当前路由补上是变更（归一签才有唯一性）', () => {
  const { tabs, changed } = reconcileTabRecords(
    [tab('/', 'Dashboard', '首页'), tab('/customer/edit/1', 'CustomerForm', '编辑客户')],
    resolve,
  );
  assert.equal(changed, true);
  assert.equal(tabs[1]?.tabKey, 'CustomerEdit');
});

test('已经对齐的页签：返回 changed=false 且内容原样', () => {
  const aligned = [
    tab('/', 'Dashboard', '首页'),
    tab('/customer', 'CustomerList', '客户管理'),
    tab('/customer/edit/1', 'CustomerForm', '编辑客户', 'CustomerEdit'),
  ];
  // 首页 closable=false 是 store 的既有形态，这里用 closable=true 不影响结论
  const { tabs, changed } = reconcileTabRecords(aligned, resolve);
  assert.equal(changed, false);
  assert.deepEqual(tabs, aligned);
});

test('空输入不炸：返回空集合且无变更', () => {
  const { tabs, changed } = reconcileTabRecords([], resolve);
  assert.equal(changed, false);
  assert.deepEqual(tabs, []);
});
