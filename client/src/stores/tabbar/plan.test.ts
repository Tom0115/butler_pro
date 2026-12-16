import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createHomeTab, type TabRecord } from './model';
import {
  planCloseAll,
  planCloseOthers,
  planCloseTab,
  planRefresh,
  refreshPlanStatus,
  type TabPlanContext,
} from './plan';

function tab(fullPath: string, extra: Partial<TabRecord> = {}): TabRecord {
  return {
    fullPath,
    cacheName: extra.cacheName ?? fullPath,
    title: extra.title ?? fullPath,
    affix: extra.affix ?? false,
    ...extra,
  };
}

function context(tabs: TabRecord[], revision = 1): TabPlanContext {
  return { tabs, revision };
}

describe('planCloseTab', () => {
  it('缺签返回 missing，钉住签返回 unclosable，均不产出确认目标', () => {
    const ctx = context([createHomeTab(), tab('/a')]);
    assert.deepEqual(planCloseTab(ctx, '/ghost'), { kind: 'missing' });
    assert.deepEqual(planCloseTab(ctx, '/home'), { kind: 'unclosable' });
  });

  it('归一签按 tabKey 身份解析，确认目标带身份与实体标题', () => {
    const target = tab('/product/brand/edit?id=1', {
      tabKey: 'ProductBrandEdit',
      title: '品牌编辑',
      entity: '华为',
    });
    const plan = planCloseTab(context([createHomeTab(), target], 7), 'ProductBrandEdit');
    assert.equal(plan.kind, 'ready');
    if (plan.kind !== 'ready') return;
    assert.equal(plan.revision, 7);
    assert.deepEqual(plan.fullPaths, ['/product/brand/edit?id=1']);
    assert.deepEqual(plan.targets, [{ identity: 'ProductBrandEdit', label: '品牌编辑 · 华为' }]);
    assert.deepEqual(plan.jumpPolicy, { kind: 'mru' });
  });
});

describe('planCloseOthers', () => {
  it('目标不存在返回 missing，没有可关的其他签返回 empty', () => {
    const ctx = context([createHomeTab(), tab('/a')]);
    assert.deepEqual(planCloseOthers(ctx, '/ghost'), { kind: 'missing' });
    assert.deepEqual(planCloseOthers(ctx, '/a'), { kind: 'empty' });
    assert.deepEqual(planCloseOthers(context([createHomeTab()]), '/home'), { kind: 'empty' });
  });

  it('只收可关的其他签，钉住签与目标签不进入关闭集合', () => {
    const tabs = [
      createHomeTab(),
      tab('/a', { tabKey: 'edit', title: '编辑' }),
      tab('/b', { title: '目标' }),
      tab('/c', { title: '列表' }),
    ];
    const plan = planCloseOthers(context(tabs, 3), '/b');
    assert.equal(plan.kind, 'ready');
    if (plan.kind !== 'ready') return;
    assert.equal(plan.revision, 3);
    assert.deepEqual(plan.fullPaths, ['/a', '/c']);
    assert.deepEqual(plan.targets, [
      { identity: 'edit', label: '编辑' },
      { identity: '/c', label: '列表' },
    ]);
    assert.deepEqual(plan.jumpPolicy, { kind: 'prefer', fullPath: '/b' });
  });
});

describe('planCloseAll', () => {
  it('仅剩钉住签时返回 empty，否则收集全部可关签并按首个幸存签回退', () => {
    assert.deepEqual(planCloseAll(context([createHomeTab()])), { kind: 'empty' });
    const plan = planCloseAll(context([createHomeTab(), tab('/a', { tabKey: 'edit' }), tab('/b')], 4));
    assert.equal(plan.kind, 'ready');
    if (plan.kind !== 'ready') return;
    assert.equal(plan.revision, 4);
    assert.deepEqual(plan.fullPaths, ['/a', '/b']);
    assert.deepEqual(plan.jumpPolicy, { kind: 'first' });
  });
});

describe('planRefresh 与 refreshPlanStatus', () => {
  it('缺签返回 missing，命中返回当前路径、身份与确认目标', () => {
    const target = tab('/product/brand/edit?id=1', { tabKey: 'ProductBrandEdit', title: '品牌编辑' });
    const ctx = context([createHomeTab(), target], 9);
    assert.deepEqual(planRefresh(ctx, '/ghost'), { kind: 'missing' });
    const plan = planRefresh(ctx, 'ProductBrandEdit');
    assert.equal(plan.kind, 'ready');
    if (plan.kind !== 'ready') return;
    assert.equal(plan.revision, 9);
    assert.equal(plan.identity, 'ProductBrandEdit');
    assert.equal(plan.fullPath, '/product/brand/edit?id=1');
    assert.deepEqual(plan.target, { identity: 'ProductBrandEdit', label: '品牌编辑' });
  });

  it('计划有效性区分 missing / stale / current', () => {
    const target = tab('/a');
    const ctx = context([createHomeTab(), target], 2);
    const plan = planRefresh(ctx, '/a');
    assert.equal(plan.kind, 'ready');
    if (plan.kind !== 'ready') return;
    assert.equal(refreshPlanStatus(ctx, plan), 'current');
    assert.equal(refreshPlanStatus({ tabs: ctx.tabs, revision: 3 }, plan), 'stale');
    assert.equal(refreshPlanStatus(context([createHomeTab(), target], 2), { ...plan, fullPath: '/renamed' }), 'stale');
    assert.equal(refreshPlanStatus(context([createHomeTab()], 2), plan), 'missing');
  });
});
