import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  applyCloseTabs,
  applyMove,
  applyOpenTab,
  applyRestoreTabs,
  applySetEntity,
  type CloseJumpPolicy,
  type TabSnapshot,
} from './actions';
import { createHomeTab, tabIdentityOf, type TabRecord, type TabRouteInput } from './model';

function route(fullPath: string, name: string, meta: TabRouteInput['meta'] = {}): TabRouteInput {
  return { fullPath, name, matched: [{}], meta: { title: meta.title ?? name, ...meta } };
}

function tab(fullPath: string, extra: Partial<TabRecord> = {}): TabRecord {
  return {
    fullPath,
    cacheName: extra.cacheName ?? fullPath,
    title: extra.title ?? fullPath,
    affix: extra.affix ?? false,
    ...extra,
  };
}

function snapshot(
  tabs: TabRecord[],
  visitOrder: string[],
  activeIdentity: string,
  activeFullPath = activeIdentity,
): TabSnapshot {
  return { tabs, visitOrder, activeIdentity, activeFullPath };
}

describe('applyOpenTab', () => {
  it('新建签并压访问序', () => {
    const prev = snapshot([createHomeTab()], [], '/home');
    const result = applyOpenTab(prev, route('/product', 'Product', { title: '商品管理' }));
    assert.equal(result.changed, true);
    assert.equal(result.tabs.length, 2);
    assert.deepEqual(result.visitOrder, ['/product']);
    assert.equal(result.jumpTo, null);
    assert.deepEqual(result.closed, []);
    assert.equal(result.activeIdentity, '/product');
    assert.equal(result.activeFullPath, '/product');
  });

  it('重复访问不裂签只压序并保留 tabs 引用', () => {
    const prev = snapshot([createHomeTab(), tab('/product'), tab('/customer')], ['/customer', '/product'], '/product');
    const result = applyOpenTab(prev, route('/product', 'Product'));
    assert.equal(result.changed, true);
    assert.equal(result.tabs, prev.tabs);
    assert.deepEqual(result.visitOrder, ['/product', '/customer']);
  });

  it('同路径同状态重访时为无变更', () => {
    const prev = snapshot([createHomeTab(), tab('/product')], ['/product', '/home'], '/product');
    const result = applyOpenTab(prev, route('/product', 'Product'));
    assert.equal(result.changed, false);
    assert.equal(result.tabs, prev.tabs);
    assert.equal(result.visitOrder, prev.visitOrder);
  });

  it('hideTab 路由激活跟随但不入签：tabs 与访问序保持原引用', () => {
    const prev = snapshot([createHomeTab()], [], '/home');
    const result = applyOpenTab(prev, route('/dev/panel', 'DevPanel', { hideTab: true }));
    assert.equal(result.changed, true);
    assert.equal(result.tabs, prev.tabs);
    assert.equal(result.visitOrder, prev.visitOrder);
    assert.equal(result.activeIdentity, '/dev/panel');
    assert.equal(result.activeFullPath, '/dev/panel');
    assert.equal(applyOpenTab(result, route('/dev/panel', 'DevPanel', { hideTab: true })).changed, false);
  });

  it('无名路由同 hideTab：激活跟随、不入签', () => {
    const prev = snapshot([createHomeTab()], [], '/home');
    const result = applyOpenTab(prev, { fullPath: '/y', meta: {} });
    assert.equal(result.changed, true);
    assert.equal(result.tabs, prev.tabs);
    assert.equal(result.activeFullPath, '/y');
  });

  it('tabKey 归一：同键原位替换 fullPath/cacheName/title 并摘除旧身份访问序', () => {
    const prev = snapshot(
      [
        createHomeTab(),
        tab('/sale/new', {
          cacheName: 'SaleNewOld',
          title: '旧标题',
          tabKey: 'sale-new',
          entity: '华为',
        }),
        tab('/stock'),
      ],
      ['sale-new', '/stock'],
      'sale-new',
    );
    const result = applyOpenTab(
      prev,
      route('/sale/new?customer=1', 'SaleNew', { title: '销售开单', tabKey: 'sale-new' }),
    );
    assert.equal(result.changed, true);
    assert.equal(result.tabs.length, 3);
    assert.equal(result.tabs[1]?.fullPath, '/sale/new?customer=1');
    assert.equal(result.tabs[1]?.cacheName, 'SaleNew');
    assert.equal(result.tabs[1]?.title, '销售开单');
    assert.equal(result.tabs[1]?.entity, undefined);
    assert.deepEqual(result.visitOrder, ['sale-new', '/stock']);
  });

  it('同路径旧签缺 tabKey 时就地补齐身份不裂签', () => {
    const prev = snapshot(
      [createHomeTab(), tab('/sale/new', { cacheName: 'SaleNew', title: '销售开单', entity: '旧实体' })],
      ['/sale/new'],
      '/sale/new',
    );
    const result = applyOpenTab(prev, route('/sale/new', 'SaleNew', { title: '销售开单', tabKey: 'sale-new' }));
    assert.equal(result.tabs.length, 2);
    assert.equal(result.tabs[1]?.tabKey, 'sale-new');
    assert.equal(result.tabs[1]?.entity, undefined);
    assert.deepEqual(result.visitOrder, ['sale-new']);
  });

  it('新建钉住签插入钉住区尾部而非数组末尾', () => {
    const prev = snapshot([createHomeTab(), tab('/a')], ['/a', '/home'], '/a');
    const result = applyOpenTab(prev, route('/pinned', 'Pinned', { affix: true }));
    assert.deepEqual(
      result.tabs.map((t) => t.fullPath),
      ['/home', '/pinned', '/a'],
    );
  });

  it('affix 路由入签带钉住标记', () => {
    const prev = snapshot([], [], '');
    const result = applyOpenTab(prev, route('/home', 'Home', { affix: true }));
    assert.equal(result.tabs[0]?.affix, true);
  });
});

describe('applySetEntity', () => {
  it('按身份写入裁剪后的实体标识', () => {
    const prev = snapshot([tab('/product/brand/edit?id=1', { title: '品牌编辑' })], [], '/product/brand/edit?id=1');
    const result = applySetEntity(prev, '/product/brand/edit?id=1', ' 华为 ');
    assert.equal(result.changed, true);
    assert.equal(result.tabs[0]?.entity, '华为');
  });

  it('归一签按 tabKey 身份定位', () => {
    const target = tab('/sale/new?customer=1', { title: '销售开单', tabKey: 'sale-new' });
    const prev = snapshot([createHomeTab(), target], ['sale-new'], 'sale-new');
    const result = applySetEntity(prev, 'sale-new', '华为');
    assert.equal(result.changed, true);
    assert.equal(result.tabs[1]?.entity, '华为');
  });

  it('空串与纯空白归一为缺失', () => {
    for (const value of ['', '  ', null]) {
      const prev = snapshot([tab('/a', { entity: '旧' })], [], '/a');
      assert.equal(applySetEntity(prev, '/a', value).tabs[0]?.entity, undefined);
    }
  });

  it('同值与缺签为无变更并返回原引用', () => {
    const prev = snapshot([tab('/a', { entity: '华为' })], ['/a'], '/a');
    const same = applySetEntity(prev, '/a', '华为');
    const ghost = applySetEntity(prev, '/ghost', 'X');
    assert.equal(same.changed, false);
    assert.equal(same.tabs, prev.tabs);
    assert.equal(ghost.changed, false);
    assert.equal(ghost.visitOrder, prev.visitOrder);
  });
});

describe('applyCloseTabs', () => {
  const mru: CloseJumpPolicy = { kind: 'mru' };

  it('空集合、不存在或钉住签为无变更并返回原引用', () => {
    const prev = snapshot([createHomeTab()], [], '/home');
    const empty = applyCloseTabs(prev, [], mru);
    const ghost = applyCloseTabs(prev, ['/ghost'], mru);
    const pinned = applyCloseTabs(prev, ['/home'], mru);
    for (const result of [empty, ghost, pinned]) {
      assert.equal(result.changed, false);
      assert.equal(result.tabs, prev.tabs);
      assert.deepEqual(result.closed, []);
    }
  });

  it('只关闭精确目标集合，钉住签即使混入请求也不被关闭，并返回实际销毁记录', () => {
    const prev = snapshot(
      [createHomeTab(), tab('/a'), tab('/b'), tab('/c')],
      ['/c', '/a', '/b', '/home'],
      '/b',
    );
    const result = applyCloseTabs(prev, ['/home', '/a', '/c'], mru);
    assert.equal(result.changed, true);
    assert.deepEqual(
      result.tabs.map((t) => t.fullPath),
      ['/home', '/b'],
    );
    assert.deepEqual(
      result.closed.map((t) => t.fullPath),
      ['/a', '/c'],
    );
    assert.deepEqual(result.visitOrder, ['/b', '/home']);
    assert.equal(result.jumpTo, null);
  });

  it('归一签按身份关闭', () => {
    const target = tab('/sale/new', { title: '销售开单', tabKey: 'sale-new' });
    const prev = snapshot([createHomeTab(), target, tab('/b')], ['/b', 'sale-new', '/home'], '/b');
    const result = applyCloseTabs(prev, ['sale-new'], mru);
    assert.deepEqual(
      result.tabs.map((t) => t.fullPath),
      ['/home', '/b'],
    );
    assert.deepEqual(result.visitOrder, ['/b', '/home']);
    assert.equal(result.jumpTo, null);
  });

  it('关后台签激活不动 jumpTo 为 null 且清理访问序', () => {
    const prev = snapshot([createHomeTab(), tab('/a'), tab('/b')], ['/a', '/b'], '/b');
    const result = applyCloseTabs(prev, ['/a'], mru);
    assert.equal(result.changed, true);
    assert.equal(result.jumpTo, null);
    assert.deepEqual(result.visitOrder, ['/b']);
    assert.deepEqual(
      result.closed.map((t) => t.fullPath),
      ['/a'],
    );
  });

  it('关激活签回 MRU 最近幸存签', () => {
    const tabs = [createHomeTab(), tab('/a'), tab('/b'), tab('/c')];
    const result = applyCloseTabs(snapshot(tabs, ['/c', '/a', '/b'], '/a'), ['/a'], mru);
    assert.equal(result.jumpTo, '/c');
  });

  it('空访问序退化位置邻接：中签关右邻、末签关左邻', () => {
    const tabs = [createHomeTab(), tab('/x'), tab('/y')];
    assert.equal(applyCloseTabs(snapshot(tabs, [], '/x'), ['/x'], mru).jumpTo, '/y');
    assert.equal(applyCloseTabs(snapshot(tabs, [], '/y'), ['/y'], mru).jumpTo, '/x');
  });

  it('访问序里的死引用不挡 MRU', () => {
    const tabs = [createHomeTab(), tab('/a'), tab('/b')];
    const result = applyCloseTabs(snapshot(tabs, ['/gone', '/a', '/b'], '/b'), ['/b'], mru);
    assert.equal(result.jumpTo, '/a');
    assert.deepEqual(result.visitOrder, ['/a']);
  });

  it('prefer 策略在激活被关时回到指定幸存签', () => {
    const tabs = [createHomeTab(), tab('/a'), tab('/b'), tab('/c')];
    const prev = snapshot(tabs, ['/c', '/a', '/b', '/home'], '/c');
    const result = applyCloseTabs(prev, ['/a', '/c'], { kind: 'prefer', identity: '/b' });
    assert.equal(result.jumpTo, '/b');
    assert.deepEqual(
      result.closed.map((t) => t.fullPath),
      ['/a', '/c'],
    );
  });

  it('prefer 目标已不在幸存集合时退化到首个幸存签', () => {
    const tabs = [createHomeTab(), tab('/a'), tab('/b')];
    const result = applyCloseTabs(snapshot(tabs, [], '/a'), ['/a'], { kind: 'prefer', identity: '/ghost' });
    assert.equal(result.jumpTo, '/home');
  });

  it('first 策略在激活被关时回到首个幸存签；激活幸存时不跳转', () => {
    const pinned = tab('/pinned', { affix: true });
    const prev = snapshot(
      [createHomeTab(), pinned, tab('/a')],
      ['/a', '/pinned', '/home'],
      '/a',
    );
    assert.equal(applyCloseTabs(prev, ['/a'], { kind: 'first' }).jumpTo, '/home');
    const activeSurvives = applyCloseTabs(
      snapshot([createHomeTab(), tab('/a')], [], '/home'),
      ['/a'],
      { kind: 'first' },
    );
    assert.equal(activeSurvives.jumpTo, null);
  });
});

describe('applyMove', () => {
  it('钉住签钉死首位区', () => {
    const prev = snapshot([createHomeTab(), tab('/a'), tab('/b')], [], '/home');
    const pinned = applyMove(prev, 0, 2);
    const toPinnedZone = applyMove(prev, 1, 0);
    assert.equal(pinned.changed, false);
    assert.equal(pinned.tabs, prev.tabs);
    assert.equal(toPinnedZone.changed, false);
    assert.deepEqual(
      toPinnedZone.tabs.map((t) => t.fullPath),
      ['/home', '/a', '/b'],
    );
  });

  it('右移与左移换位正确且不动访问序', () => {
    const order = ['/b', '/a'];
    const prev = snapshot([createHomeTab(), tab('/a'), tab('/b')], order, '/home');
    const right = applyMove(prev, 1, 2);
    const left = applyMove(prev, 2, 1);
    assert.deepEqual(
      right.tabs.map((t) => t.fullPath),
      ['/home', '/b', '/a'],
    );
    assert.deepEqual(
      left.tabs.map((t) => t.fullPath),
      ['/home', '/b', '/a'],
    );
    assert.equal(right.visitOrder, prev.visitOrder);
    assert.equal(left.visitOrder, prev.visitOrder);
  });

  it('多个钉住签时非钉住签仍可越过钉住区外自由移动', () => {
    const pinned = tab('/pinned', { affix: true });
    const prev = snapshot([createHomeTab(), pinned, tab('/a'), tab('/b')], [], '/home');
    const moved = applyMove(prev, 2, 3);
    const blocked = applyMove(prev, 2, 1);
    assert.deepEqual(
      moved.tabs.map((t) => t.fullPath),
      ['/home', '/pinned', '/b', '/a'],
    );
    assert.equal(blocked.changed, false);
    assert.equal(blocked.tabs, prev.tabs);
  });

  it('越界钳制到合法区间，非法入参与原地移动为无变更', () => {
    const tabs = [createHomeTab(), tab('/a'), tab('/b')];
    const prev = snapshot(tabs, [], '/home');
    assert.deepEqual(
      applyMove(prev, 1, 9).tabs.map((t) => t.fullPath),
      ['/home', '/b', '/a'],
    );
    assert.equal(applyMove(prev, 1, 1).changed, false);
    assert.equal(applyMove(prev, 1, 1).tabs, tabs);
    assert.equal(applyMove(prev, 9, 1).changed, false);
    assert.equal(applyMove(prev, Number.NaN, 1).changed, false);
  });
});

describe('applyRestoreTabs', () => {
  it('回插已关闭记录且钉住签稳定前置', () => {
    const home = createHomeTab();
    const closedA = tab('/a', { title: 'A' });
    const closedB = tab('/b', { title: 'B' });
    const prev = snapshot([home], ['/home'], '/home');
    const result = applyRestoreTabs(prev, [closedA, closedB]);
    assert.equal(result.changed, true);
    assert.deepEqual(
      result.tabs.map((t) => t.fullPath),
      ['/home', '/a', '/b'],
    );
    assert.deepEqual(result.visitOrder, ['/a', '/b', '/home']);
    assert.equal(result.activeIdentity, '/home');
  });

  it('身份已存在的记录跳过回插', () => {
    const home = createHomeTab();
    const survivor = tab('/a');
    const closedA = tab('/a', { title: 'A' });
    const prev = snapshot([home, survivor], ['/a', '/home'], '/a');
    const result = applyRestoreTabs(prev, [closedA]);
    assert.equal(result.changed, false);
    assert.equal(result.tabs, prev.tabs);
  });

  it('钉住记录回插后归位钉住区', () => {
    const home = createHomeTab();
    const survivor = tab('/a');
    const closedPinned = tab('/pinned', { affix: true });
    const prev = snapshot([home, survivor], ['/a', '/home'], '/a');
    const result = applyRestoreTabs(prev, [closedPinned]);
    assert.deepEqual(
      result.tabs.map((t) => t.fullPath),
      ['/home', '/pinned', '/a'],
    );
    assert.equal(tabIdentityOf(result.tabs[1]!), '/pinned');
  });
});
