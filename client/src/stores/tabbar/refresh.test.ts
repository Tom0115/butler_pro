import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  beginReload,
  cachedTabNames,
  claimRefresh,
  emptyRefreshState,
  isRefreshActive,
  refreshTickOf,
  releaseRefresh,
  settleReload,
} from './refresh';
import { createHomeTab, tabIdentityOf, type TabRecord } from './model';

function tab(fullPath: string, extra: Partial<TabRecord> = {}): TabRecord {
  return {
    fullPath,
    cacheName: extra.cacheName ?? fullPath,
    title: extra.title ?? fullPath,
    affix: extra.affix ?? false,
    ...extra,
  };
}

describe('refresh state transitions', () => {
  it('占位：未占状态可占，已占返回 null', () => {
    const state = emptyRefreshState();
    const claimed = claimRefresh(state, '/a');
    assert.notEqual(claimed, null);
    if (!claimed) return;
    assert.equal(isRefreshActive(claimed, '/a'), true);
    assert.equal(claimRefresh(claimed, '/a'), null);
    assert.equal(refreshTickOf(claimed, '/a'), 0);
  });

  it('重载：phase 切 reloading 与 tick 推进一次完成', () => {
    const claimed = claimRefresh(emptyRefreshState(), '/a');
    assert.notEqual(claimed, null);
    if (!claimed) return;
    const reloading = beginReload(claimed, '/a');
    assert.equal(refreshTickOf(reloading, '/a'), 1);
    assert.equal(isRefreshActive(reloading, '/a'), true);
  });

  it('回落：reloading 回 pending，其他状态不动', () => {
    const claimed = claimRefresh(emptyRefreshState(), '/a')!;
    const reloading = beginReload(claimed, '/a');
    const settled = settleReload(reloading, '/a');
    assert.equal(refreshTickOf(settled, '/a'), 1);
    const untouched = settleReload(claimed, '/a');
    assert.equal(untouched, claimed);
  });

  it('释放：phase 移除而 tick 保留，可再次占位且 tick 延续', () => {
    const claimed = claimRefresh(emptyRefreshState(), '/a')!;
    const reloading = beginReload(claimed, '/a');
    const settled = settleReload(reloading, '/a');
    const released = releaseRefresh(settled, '/a');
    assert.equal(isRefreshActive(released, '/a'), false);
    assert.equal(refreshTickOf(released, '/a'), 1);
    const reclaimed = claimRefresh(released, '/a')!;
    const reloaded = beginReload(reclaimed, '/a');
    assert.equal(refreshTickOf(reloaded, '/a'), 2);
  });

  it('重复释放为无变更', () => {
    const state = emptyRefreshState();
    assert.equal(releaseRefresh(state, '/a'), state);
  });
});

describe('cachedTabNames', () => {
  it('无刷新时为 tabs 缓存名去重列表', () => {
    const tabs = [createHomeTab(), tab('/product', { cacheName: 'Product' }), tab('/a', { cacheName: 'Product' })];
    assert.deepEqual(cachedTabNames(tabs, emptyRefreshState()), ['Home', 'Product']);
  });

  it('reloading 且缓存名独占时摘除 include', () => {
    const tabs = [createHomeTab(), tab('/product', { cacheName: 'Product' })];
    const identity = tabIdentityOf(tabs[1]!);
    const claimed = claimRefresh(emptyRefreshState(), identity)!;
    assert.deepEqual(cachedTabNames(tabs, claimed), ['Home', 'Product']);
    const reloading = beginReload(claimed, identity);
    assert.deepEqual(cachedTabNames(tabs, reloading), ['Home']);
    const settled = settleReload(reloading, identity);
    assert.deepEqual(cachedTabNames(tabs, settled), ['Home', 'Product']);
  });

  it('共享缓存名刷新时不摘除 include', () => {
    const tabs = [createHomeTab(), tab('/product', { cacheName: 'Product' }), tab('/a', { cacheName: 'Product' })];
    const identity = tabIdentityOf(tabs[1]!);
    const reloading = beginReload(claimRefresh(emptyRefreshState(), identity)!, identity);
    assert.deepEqual(cachedTabNames(tabs, reloading), ['Home', 'Product']);
  });
});
