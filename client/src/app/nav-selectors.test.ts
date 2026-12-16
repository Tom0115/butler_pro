import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { badgeCountOf, pageTitle } from './nav-selectors';

describe('nav-selectors', () => {
  it('pageTitle 从事实表按 route 取显示名', () => {
    assert.equal(pageTitle({ route: 'ProductBrand' }), '品牌管理');
    assert.equal(pageTitle({ route: 'Home' }), '首页');
  });

  it('badgeCountOf 忽略缺失/非正数计数', () => {
    const page = { route: 'StockList', badge: 'stock-alert' } as const;
    assert.equal(badgeCountOf(page, { 'stock-alert': 3 }), 3);
    assert.equal(badgeCountOf(page, {}), undefined);
    assert.equal(badgeCountOf(page, { 'stock-alert': 0 }), undefined);
  });
});
