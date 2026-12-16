import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { reconcileTabRecords } from './reconcile';
import type { TabRecord, TabRouteInput } from './model';

function resolveTable(paths: Record<string, TabRouteInput['meta'] & { name?: string }>) {
  return (fullPath: string): TabRouteInput => {
    const bare = fullPath.split('?')[0] ?? fullPath;
    const entry = paths[bare];
    if (!entry) return { fullPath: '/', matched: [], meta: {} };
    return { fullPath, matched: [{}], name: entry.name ?? bare, meta: { ...entry } };
  };
}

function record(fullPath: string, extra: Partial<TabRecord> = {}): TabRecord {
  return { fullPath, cacheName: extra.cacheName ?? fullPath, title: extra.title ?? fullPath, affix: extra.affix ?? false, ...extra };
}

describe('reconcileTabRecords', () => {
  const table = resolveTable({
    '/home': { name: 'Home', title: '首页', affix: true },
    '/product': { name: 'Product', title: '商品管理' },
    '/sale/new': { name: 'SaleNew', title: '销售开单', tabKey: 'sale-new' },
    '/dev': { name: 'DevDemo', title: '演示', hideTab: true },
  });

  it('存活签原样保留且 changed 为 false', () => {
    const saved = [record('/home', { cacheName: 'Home', title: '首页', affix: true }), record('/product', { cacheName: 'Product', title: '商品管理' })];
    const result = reconcileTabRecords(saved, table);
    assert.equal(result.changed, false);
    assert.deepEqual(result.tabs, saved);
  });

  it('路由表已无此路径（命中链为空）弃签', () => {
    const result = reconcileTabRecords([record('/ghost')], table);
    assert.deepEqual(result.tabs, []);
    assert.equal(result.changed, true);
  });

  it('catch-all 兜底解析出不同 fullPath 弃签', () => {
    const result = reconcileTabRecords([record('/product/unknown-sub')], table);
    assert.deepEqual(result.tabs, []);
    assert.equal(result.changed, true);
  });

  it('改名后按当前路由表重算 cacheName/title/tabKey/affix', () => {
    const saved = [record('/product', { cacheName: 'ProductOld', title: '旧名' })];
    const result = reconcileTabRecords(saved, table);
    assert.equal(result.changed, true);
    assert.deepEqual(result.tabs, [record('/product', { cacheName: 'Product', title: '商品管理' })]);
  });

  it('hideTab 路由弃签', () => {
    const result = reconcileTabRecords([record('/dev', { cacheName: 'DevDemo', title: '演示' })], table);
    assert.deepEqual(result.tabs, []);
    assert.equal(result.changed, true);
  });

  it('同 fullPath 与同 tabKey 重复只留首条', () => {
    const saved = [
      record('/product', { cacheName: 'Product', title: '商品管理' }),
      record('/product', { cacheName: 'Product', title: '商品管理' }),
      record('/sale/new', { cacheName: 'SaleNew', title: '销售开单', tabKey: 'sale-new' }),
      record('/sale/new?x=1', { cacheName: 'SaleNew', title: '销售开单', tabKey: 'sale-new' }),
    ];
    const result = reconcileTabRecords(saved, table);
    assert.deepEqual(
      result.tabs.map((t) => t.fullPath),
      ['/product', '/sale/new'],
    );
    assert.equal(result.changed, true);
  });

  it('entity 原样保留且 changed 为 false，标题仍为路由表基名', () => {
    const saved = [record('/product', { cacheName: 'Product', title: '商品管理', entity: '华为' })];
    const result = reconcileTabRecords(saved, table);
    assert.equal(result.changed, false);
    assert.deepEqual(result.tabs, [record('/product', { cacheName: 'Product', title: '商品管理', entity: '华为' })]);
  });

  it('空串 entity 归一为缺失并标记 changed', () => {
    const saved = [record('/product', { cacheName: 'Product', title: '商品管理', entity: '  ' })];
    const result = reconcileTabRecords(saved, table);
    assert.equal(result.changed, true);
    assert.deepEqual(result.tabs, [record('/product', { cacheName: 'Product', title: '商品管理' })]);
  });

  it('非字符串 entity 丢弃', () => {
    const saved = [{ fullPath: '/product', cacheName: 'Product', title: '商品管理', affix: false, entity: 42 } as unknown as TabRecord];
    const result = reconcileTabRecords(saved, table);
    assert.deepEqual(result.tabs, [record('/product', { cacheName: 'Product', title: '商品管理' })]);
    assert.equal(result.changed, true);
  });

  it('钉住签被水合到非头部时稳定归位并标记 changed', () => {
    const saved = [
      record('/product', { cacheName: 'Product', title: '商品管理' }),
      record('/home', { cacheName: 'Home', title: '首页', affix: true }),
    ];
    const result = reconcileTabRecords(saved, table);
    assert.deepEqual(
      result.tabs.map((t) => t.fullPath),
      ['/home', '/product'],
    );
    assert.equal(result.changed, true);
  });
});
