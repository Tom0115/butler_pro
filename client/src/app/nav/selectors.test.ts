import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { NAV_ENTRIES } from './registry';
import { badgeCountOf, findEntryByKey, findPanelByKey, pageTitle } from './selectors';

describe('nav-selectors', () => {
  it('pageTitle 从事实表按 route 取显示名', () => {
    assert.equal(pageTitle({ route: 'ProductBrand' }), '品牌管理');
    assert.equal(pageTitle({ route: 'Home' }), '首页');
  });

  it('badgeCountOf 只接受正安全整数', () => {
    const page = { route: 'StockList', badge: 'stock-alert' } as const;
    assert.equal(badgeCountOf(page, { 'stock-alert': 3 }), 3);
    assert.equal(badgeCountOf(page, {}), undefined);
    assert.equal(badgeCountOf(page, { 'stock-alert': 0 }), undefined);
    assert.equal(badgeCountOf(page, { 'stock-alert': -2 }), undefined);
    assert.equal(badgeCountOf(page, { 'stock-alert': 1.5 }), undefined);
    assert.equal(badgeCountOf(page, { 'stock-alert': Number.NaN }), undefined);
    assert.equal(badgeCountOf(page, { 'stock-alert': Number.POSITIVE_INFINITY }), undefined);
  });

  it('findEntryByKey 命中/缺失', () => {
    assert.equal(findEntryByKey(NAV_ENTRIES, 'home')?.key, 'home');
    assert.equal(findEntryByKey(NAV_ENTRIES, 'archive')?.key, 'archive');
    assert.equal(findEntryByKey(NAV_ENTRIES, 'unknown'), null);
  });

  it('findPanelByKey 仅返回 leaf/group 面板入口', () => {
    assert.equal(findPanelByKey(NAV_ENTRIES, 'stock')?.key, 'stock');
    assert.equal(findPanelByKey(NAV_ENTRIES, 'archive')?.key, 'archive');
    assert.equal(findPanelByKey(NAV_ENTRIES, 'home'), null);
    assert.equal(findPanelByKey(NAV_ENTRIES, 'unknown'), null);
  });
});
