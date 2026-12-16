import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { badgeCountOf, pageKeyOf, pageTitle } from './nav-selectors';

describe('nav-selectors', () => {
  it('pageKeyOf / pageTitle：live 取 RouteKey 与事实表 title，reserved 取自身字段', () => {
    const live = { kind: 'live', route: 'ProductBrand' } as const;
    const reserved = { kind: 'reserved', key: 'sale-rank', label: '销售排行' } as const;
    assert.equal(pageKeyOf(live), 'ProductBrand');
    assert.equal(pageTitle(live), '品牌管理');
    assert.equal(pageKeyOf(reserved), 'sale-rank');
    assert.equal(pageTitle(reserved), '销售排行');
    assert.equal(pageTitle({ kind: 'live', route: 'Home' } as const), '首页');
  });

  it('badgeCountOf 忽略缺失/非正数计数', () => {
    const page = { kind: 'live', route: 'StockList', badge: 'stock-alert' } as const;
    assert.equal(badgeCountOf(page, { 'stock-alert': 3 }), 3);
    assert.equal(badgeCountOf(page, {}), undefined);
    assert.equal(badgeCountOf(page, { 'stock-alert': 0 }), undefined);
  });
});
