import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { NAV_ENTRIES } from './nav-registry';
import { badgeCountOf, entryPages, findEntryKeyByRoute, pageKeyOf, pageTitle } from './nav-selectors';

describe('nav-selectors', () => {
  it('entryPages 覆盖叶子单页与分组所有分区', () => {
    const dashboard = NAV_ENTRIES.find((entry) => entry.key === 'dashboard');
    const archive = NAV_ENTRIES.find((entry) => entry.key === 'archive');
    assert.ok(dashboard && archive);
    assert.equal(entryPages(dashboard).length, 1);
    assert.equal(entryPages(archive).length, 4);
  });

  it('pageKeyOf / pageTitle：live 取 RouteKey 与事实表 title，reserved 取自身字段', () => {
    const live = { kind: 'live', route: 'ProductBrand' } as const;
    const reserved = { kind: 'reserved', key: 'sale-rank', label: '销售排行' } as const;
    assert.equal(pageKeyOf(live), 'ProductBrand');
    assert.equal(pageTitle(live), '品牌管理');
    assert.equal(pageKeyOf(reserved), 'sale-rank');
    assert.equal(pageTitle(reserved), '销售排行');
  });

  it('badgeCountOf 忽略缺失/非正数计数', () => {
    const page = { kind: 'live', route: 'StockList', badge: 'stock-alert' } as const;
    assert.equal(badgeCountOf(page, { 'stock-alert': 3 }), 3);
    assert.equal(badgeCountOf(page, {}), undefined);
    assert.equal(badgeCountOf(page, { 'stock-alert': 0 }), undefined);
  });

  it('findEntryKeyByRoute 定位叶子/分组页所属入口', () => {
    assert.equal(findEntryKeyByRoute(NAV_ENTRIES, 'Dashboard'), 'dashboard');
    assert.equal(findEntryKeyByRoute(NAV_ENTRIES, 'ProductBrand'), 'archive');
    assert.equal(findEntryKeyByRoute(NAV_ENTRIES, 'SystemAuditLog'), 'system');
    assert.equal(findEntryKeyByRoute(NAV_ENTRIES, 'UnknownRoute'), null);
  });
});
