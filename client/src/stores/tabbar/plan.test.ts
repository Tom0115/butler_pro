import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createHomeTab, type TabRecord } from './model';
import {
  closePlanStatus,
  planCloseAll,
  planCloseOthers,
  planCloseTab,
  planRefresh,
  refreshPlanStatus,
  tabReplacementTargetOf,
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

function context(tabs: TabRecord[]): TabPlanContext {
  return { tabs };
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
    const plan = planCloseTab(context([createHomeTab(), target]), 'ProductBrandEdit');
    assert.equal(plan.kind, 'ready');
    if (plan.kind !== 'ready') return;
    assert.deepEqual(plan.identities, ['ProductBrandEdit']);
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
    const plan = planCloseOthers(context(tabs), '/b');
    assert.equal(plan.kind, 'ready');
    if (plan.kind !== 'ready') return;
    assert.deepEqual(plan.identities, ['edit', '/c']);
    assert.deepEqual(plan.targets, [
      { identity: 'edit', label: '编辑' },
      { identity: '/c', label: '列表' },
    ]);
    assert.deepEqual(plan.jumpPolicy, { kind: 'prefer', identity: '/b' });
  });
});

describe('planCloseAll', () => {
  it('仅剩钉住签时返回 empty，否则收集全部可关签并按首个幸存签回退', () => {
    assert.deepEqual(planCloseAll(context([createHomeTab()])), { kind: 'empty' });
    const plan = planCloseAll(context([createHomeTab(), tab('/a', { tabKey: 'edit' }), tab('/b')]));
    assert.equal(plan.kind, 'ready');
    if (plan.kind !== 'ready') return;
    assert.deepEqual(plan.identities, ['edit', '/b']);
    assert.deepEqual(plan.jumpPolicy, { kind: 'first' });
  });
});

describe('planRefresh', () => {
  it('缺签返回 missing，命中返回当前路径、身份与确认目标', () => {
    const target = tab('/product/brand/edit?id=1', { tabKey: 'ProductBrandEdit', title: '品牌编辑' });
    const ctx = context([createHomeTab(), target]);
    assert.deepEqual(planRefresh(ctx, '/ghost'), { kind: 'missing' });
    const plan = planRefresh(ctx, 'ProductBrandEdit');
    assert.equal(plan.kind, 'ready');
    if (plan.kind !== 'ready') return;
    assert.equal(plan.identity, 'ProductBrandEdit');
    assert.equal(plan.fullPath, '/product/brand/edit?id=1');
    assert.deepEqual(plan.target, { identity: 'ProductBrandEdit', label: '品牌编辑' });
  });
});

describe('closePlanStatus', () => {
  it('确认集合全部存在且可关时为 current', () => {
    const tabs = [createHomeTab(), tab('/a', { tabKey: 'edit' }), tab('/b')];
    const plan = planCloseAll(context(tabs));
    assert.equal(plan.kind, 'ready');
    if (plan.kind !== 'ready') return;
    assert.equal(closePlanStatus(context(tabs), plan), 'current');
  });

  it('任一目标消失或翻为钉住时为 stale', () => {
    const tabs = [createHomeTab(), tab('/a'), tab('/b')];
    const plan = planCloseTab(context(tabs), '/a');
    assert.equal(plan.kind, 'ready');
    if (plan.kind !== 'ready') return;
    assert.equal(closePlanStatus(context([createHomeTab(), tab('/b')]), plan), 'stale');
    assert.equal(closePlanStatus(context([createHomeTab(), tab('/a', { affix: true }), tab('/b')]), plan), 'stale');
  });

  it('目标 fullPath 变化不影响 close 计划有效性', () => {
    const target = tab('/sale/new', { tabKey: 'sale-new', title: '销售开单' });
    const plan = planCloseTab(context([createHomeTab(), target]), 'sale-new');
    assert.equal(plan.kind, 'ready');
    if (plan.kind !== 'ready') return;
    const replaced = [createHomeTab(), tab('/sale/new?customer=1', { tabKey: 'sale-new', title: '销售开单' })];
    assert.equal(closePlanStatus(context(replaced), plan), 'current');
  });
});

describe('refreshPlanStatus', () => {
  it('计划有效性区分 missing / stale / current', () => {
    const target = tab('/a');
    const ctx = context([createHomeTab(), target]);
    const plan = planRefresh(ctx, '/a');
    assert.equal(plan.kind, 'ready');
    if (plan.kind !== 'ready') return;
    assert.equal(refreshPlanStatus(ctx, plan), 'current');
    assert.equal(refreshPlanStatus(context([createHomeTab()]), plan), 'missing');
    assert.equal(refreshPlanStatus(context([createHomeTab(), tab('/a', { entity: '华为' })]), plan), 'current');
  });

  it('归一签换参后身份仍在而路径已变时为 stale', () => {
    const target = tab('/sale/new', { tabKey: 'sale-new', title: '销售开单' });
    const plan = planRefresh(context([createHomeTab(), target]), 'sale-new');
    assert.equal(plan.kind, 'ready');
    if (plan.kind !== 'ready') return;
    const replaced = context([createHomeTab(), tab('/sale/new?customer=1', { tabKey: 'sale-new', title: '销售开单' })]);
    assert.equal(refreshPlanStatus(replaced, plan), 'stale');
  });
});

describe('tabReplacementTargetOf', () => {
  const tabs = [
    createHomeTab(),
    tab('/product', { cacheName: 'Product', title: '商品管理' }),
    tab('/product/brand/edit?id=1', { cacheName: 'ProductBrandEdit', title: '品牌编辑', tabKey: 'ProductBrandEdit', entity: '公牛' }),
    tab('/sale/new', { cacheName: 'SaleNew', title: '销售开单', tabKey: 'sale-new' }),
  ];

  it('普通路由与切换到已有页签不触发替换确认', () => {
    assert.equal(tabReplacementTargetOf({ fullPath: '/product', meta: { title: '商品管理' } }, tabs), null);
    assert.equal(
      tabReplacementTargetOf({ fullPath: '/sale/new', meta: { title: '销售开单', tabKey: 'sale-new' } }, tabs),
      null,
    );
  });

  it('tabKey 首次打开返回 null', () => {
    assert.equal(
      tabReplacementTargetOf({ fullPath: '/fresh/tab', meta: { title: '新页签', tabKey: 'fresh' } }, tabs),
      null,
    );
  });

  it('同 tabKey 换 fullPath 命中已有签，label 带实体后缀与命令路径同源', () => {
    assert.deepEqual(
      tabReplacementTargetOf(
        { fullPath: '/product/brand/edit?id=2', meta: { title: '品牌编辑', tabKey: 'ProductBrandEdit' } },
        tabs,
      ),
      { identity: 'ProductBrandEdit', label: '品牌编辑 · 公牛' },
    );
  });

  it('无 tabKey 的路由不产生替换目标', () => {
    assert.equal(tabReplacementTargetOf({ fullPath: '/product?x=1', meta: { title: '商品管理' } }, tabs), null);
  });
});
