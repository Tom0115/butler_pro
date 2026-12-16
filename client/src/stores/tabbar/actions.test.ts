import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  applyClose,
  applyCloseAll,
  applyCloseOthers,
  applyMove,
  applyOpenTab,
  applySetEntity,
  touchVisit,
} from './actions';
import { createHomeTab, type TabRecord, type TabRouteInput } from './model';

function route(fullPath: string, name: string, meta: TabRouteInput['meta'] = {}): TabRouteInput {
  return { fullPath, name, matched: [{}], meta: { title: meta.title ?? name, ...meta } };
}

function tab(fullPath: string, extra: Partial<TabRecord> = {}): TabRecord {
  return { fullPath, cacheName: extra.cacheName ?? fullPath, title: extra.title ?? fullPath, affix: extra.affix ?? false, ...extra };
}

function snapshot(tabs: TabRecord[], order: string[], activeFullPath: string) {
  return { tabs, order, activeFullPath };
}

describe('touchVisit', () => {
  it('重访去重且最近在前', () => {
    const tabs = [tab('/a'), tab('/b')];
    assert.deepEqual(touchVisit(['/b', '/a'], tabs, '/a'), ['/a', '/b']);
  });

  it('归一签旧 fullPath 随键摘除不留死引用（压序用替换前快照）', () => {
    const beforeReplace = [tab('/sale/new?customer=1', { tabKey: 'sale-new' }), tab('/stock')];
    const order = ['/sale/new?customer=1', '/stock'];
    assert.deepEqual(touchVisit(order, beforeReplace, '/sale/new?customer=2', 'sale-new'), [
      '/sale/new?customer=2',
      '/stock',
    ]);
  });
});

describe('applyOpenTab', () => {
  it('新建签并压访问序', () => {
    const prev = snapshot([createHomeTab()], [], '/dashboard');
    const result = applyOpenTab(prev, route('/product', 'Product', { title: '商品管理' }));
    assert.equal(result.tabs.length, 2);
    assert.deepEqual(result.order, ['/product']);
    assert.equal(result.jumpTo, null);
  });

  it('重复访问不裂签只压序', () => {
    const prev = snapshot([createHomeTab(), tab('/product')], ['/product'], '/product');
    const result = applyOpenTab(prev, route('/product', 'Product'));
    assert.equal(result.tabs.length, 2);
    assert.deepEqual(result.order, ['/product']);
  });

  it('hideTab 与无名路由不入签', () => {
    const prev = snapshot([createHomeTab()], [], '/dashboard');
    assert.deepEqual(applyOpenTab(prev, route('/x', 'X', { hideTab: true })).tabs.length, 1);
    assert.deepEqual(applyOpenTab(prev, { fullPath: '/y', meta: {} }).tabs.length, 1);
  });

  it('tabKey 归一：同键原位替换 fullPath/cacheName/title 不裂签', () => {
    const prev = snapshot(
      [createHomeTab(), tab('/sale/new', { cacheName: 'SaleNew', title: '销售开单', tabKey: 'sale-new' })],
      ['/sale/new'],
      '/sale/new',
    );
    const result = applyOpenTab(prev, route('/sale/new?customer=1', 'SaleNew', { title: '销售开单', tabKey: 'sale-new' }));
    assert.equal(result.tabs.length, 2);
    assert.equal(result.tabs[1]?.fullPath, '/sale/new?customer=1');
    assert.equal(result.tabs[1]?.cacheName, 'SaleNew');
    assert.deepEqual(result.order, ['/sale/new?customer=1']);
  });

  it('affix 路由入签带钉住标记', () => {
    const prev = snapshot([], [], '');
    const result = applyOpenTab(prev, route('/dashboard', 'Dashboard', { affix: true }));
    assert.equal(result.tabs[0]?.affix, true);
  });

  it('tabKey 归一替换时清掉旧实体标识', () => {
    const prev = snapshot(
      [createHomeTab(), tab('/product/brand/edit?id=1', { cacheName: 'ProductBrandEdit', title: '品牌编辑', tabKey: 'ProductBrandEdit', entity: '华为' })],
      ['/product/brand/edit?id=1'],
      '/product/brand/edit?id=1',
    );
    const result = applyOpenTab(prev, route('/product/brand/edit', 'ProductBrandEdit', { title: '品牌编辑', tabKey: 'ProductBrandEdit' }));
    assert.equal(result.tabs[1]?.entity, undefined);
    assert.equal(result.tabs[1]?.fullPath, '/product/brand/edit');
  });
});

describe('applySetEntity', () => {
  it('写入裁剪后的实体标识', () => {
    const prev = snapshot([tab('/product/brand/edit?id=1', { title: '品牌编辑' })], [], '/product/brand/edit?id=1');
    const result = applySetEntity(prev, '/product/brand/edit?id=1', ' 华为 ');
    assert.equal(result.tabs[0]?.entity, '华为');
  });

  it('空串与纯空白归一为缺失', () => {
    const prev = snapshot([tab('/a', { entity: '旧' })], [], '/a');
    assert.equal(applySetEntity(prev, '/a', '').tabs[0]?.entity, undefined);
    assert.equal(applySetEntity(prev, '/a', '  ').tabs[0]?.entity, undefined);
    assert.equal(applySetEntity(prev, '/a', null).tabs[0]?.entity, undefined);
  });

  it('同值与缺签为纯 no-op 返回原引用', () => {
    const prev = snapshot([tab('/a', { entity: '华为' })], ['/a'], '/a');
    assert.equal(applySetEntity(prev, '/a', '华为').tabs, prev.tabs);
    assert.equal(applySetEntity(prev, '/ghost', 'X').tabs, prev.tabs);
  });
});

describe('applyClose', () => {
  it('不存在或钉住签返回 null', () => {
    const prev = snapshot([createHomeTab()], [], '/dashboard');
    assert.equal(applyClose(prev, '/ghost'), null);
    assert.equal(applyClose(prev, '/dashboard'), null);
  });

  it('关后台签激活不动 jumpTo 为 null', () => {
    const prev = snapshot([createHomeTab(), tab('/a'), tab('/b')], ['/b', '/a'], '/b');
    const result = applyClose(prev, '/a');
    assert.equal(result?.jumpTo, null);
    assert.equal(prev.activeFullPath, '/b');
  });

  it('关激活签回 MRU 最近幸存签', () => {
    const tabs = [createHomeTab(), tab('/a'), tab('/b'), tab('/c')];
    const order = ['/c', '/a', '/b'];
    const result = applyClose(snapshot(tabs, order, '/a'), '/a');
    assert.equal(result?.jumpTo, '/c');
  });

  it('空访问序退化位置邻接：中签关右邻、末签关左邻', () => {
    const tabs = [createHomeTab(), tab('/x'), tab('/y')];
    assert.equal(applyClose(snapshot(tabs, [], '/x'), '/x')?.jumpTo, '/y');
    assert.equal(applyClose(snapshot(tabs, [], '/y'), '/y')?.jumpTo, '/x');
  });

  it('访问序里的死引用不挡 MRU', () => {
    const tabs = [createHomeTab(), tab('/a'), tab('/b')];
    const order = ['/gone', '/a', '/b'];
    const result = applyClose(snapshot(tabs, order, '/b'), '/b');
    assert.equal(result?.jumpTo, '/a');
  });
});

describe('applyCloseOthers', () => {
  it('保留钉住签与目标签', () => {
    const prev = snapshot([createHomeTab(), tab('/a'), tab('/b'), tab('/c')], [], '/c');
    const result = applyCloseOthers(prev, '/b');
    assert.deepEqual(
      result.tabs.map((t) => t.fullPath),
      ['/dashboard', '/b'],
    );
    assert.equal(result.jumpTo, '/b');
  });

  it('激活签幸存时不跳转', () => {
    const prev = snapshot([createHomeTab(), tab('/a'), tab('/b')], [], '/b');
    const result = applyCloseOthers(prev, '/b');
    assert.equal(result.jumpTo, null);
  });
});

describe('applyCloseAll', () => {
  it('仅留钉住签；激活被关回钉住签', () => {
    const prev = snapshot([createHomeTab(), tab('/a')], [], '/a');
    const result = applyCloseAll(prev);
    assert.deepEqual(result.tabs.map((t) => t.fullPath), ['/dashboard']);
    assert.equal(result.jumpTo, '/dashboard');
    assert.deepEqual(result.order, []);
  });

  it('激活本就是钉住签时不跳转', () => {
    const prev = snapshot([createHomeTab(), tab('/a')], [], '/dashboard');
    assert.equal(applyCloseAll(prev).jumpTo, null);
  });
});

describe('applyMove', () => {
  it('钉住签钉死首位区', () => {
    const tabs = [createHomeTab(), tab('/a'), tab('/b')];
    assert.equal(applyMove(tabs, 0, 2), tabs);
    assert.deepEqual(
      applyMove(tabs, 1, 0).map((t) => t.fullPath),
      ['/dashboard', '/a', '/b'],
    );
  });

  it('右移与左移换位正确', () => {
    const tabs = [createHomeTab(), tab('/a'), tab('/b')];
    assert.deepEqual(
      applyMove(tabs, 1, 2).map((t) => t.fullPath),
      ['/dashboard', '/b', '/a'],
    );
    assert.deepEqual(
      applyMove(tabs, 2, 1).map((t) => t.fullPath),
      ['/dashboard', '/b', '/a'],
    );
  });

  it('越界钳制到合法区间', () => {
    const tabs = [createHomeTab(), tab('/a'), tab('/b')];
    assert.deepEqual(
      applyMove(tabs, 1, 9).map((t) => t.fullPath),
      ['/dashboard', '/b', '/a'],
    );
    assert.equal(applyMove(tabs, 1, 1), tabs);
  });
});
