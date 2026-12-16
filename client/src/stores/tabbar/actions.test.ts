import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  applyClose,
  applyCloseAll,
  applyCloseOthers,
  applyMove,
  applyOpenTab,
  applySetEntity,
  type TabSnapshot,
} from './actions';
import { createHomeTab, type TabRecord, type TabRouteInput } from './model';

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

function snapshot(tabs: TabRecord[], order: string[], activeFullPath: string): TabSnapshot {
  return { tabs, order, activeFullPath };
}

describe('applyOpenTab', () => {
  it('新建签并压访问序', () => {
    const prev = snapshot([createHomeTab()], [], '/home');
    const result = applyOpenTab(prev, route('/product', 'Product', { title: '商品管理' }));
    assert.equal(result.changed, true);
    assert.equal(result.tabs.length, 2);
    assert.deepEqual(result.order, ['/product']);
    assert.equal(result.jumpTo, null);
  });

  it('重复访问不裂签只压序并保留 tabs 引用', () => {
    const prev = snapshot([createHomeTab(), tab('/product'), tab('/customer')], ['/customer', '/product'], '/product');
    const result = applyOpenTab(prev, route('/product', 'Product'));
    assert.equal(result.changed, true);
    assert.equal(result.tabs, prev.tabs);
    assert.deepEqual(result.order, ['/product', '/customer']);
  });

  it('hideTab 与无名路由为无变更', () => {
    const prev = snapshot([createHomeTab()], [], '/home');
    const hidden = applyOpenTab(prev, route('/x', 'X', { hideTab: true }));
    const anonymous = applyOpenTab(prev, { fullPath: '/y', meta: {} });
    assert.equal(hidden.changed, false);
    assert.equal(anonymous.changed, false);
    assert.equal(hidden.tabs, prev.tabs);
    assert.equal(anonymous.order, prev.order);
  });

  it('tabKey 归一：同键原位替换 fullPath/cacheName/title 并摘除旧路径访问序', () => {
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
      ['/sale/new', '/stock'],
      '/sale/new',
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
    assert.deepEqual(result.order, ['/sale/new?customer=1', '/stock']);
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
    assert.deepEqual(result.order, ['/sale/new']);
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
  it('写入裁剪后的实体标识', () => {
    const prev = snapshot([tab('/product/brand/edit?id=1', { title: '品牌编辑' })], [], '/product/brand/edit?id=1');
    const result = applySetEntity(prev, '/product/brand/edit?id=1', ' 华为 ');
    assert.equal(result.changed, true);
    assert.equal(result.tabs[0]?.entity, '华为');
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
    assert.equal(ghost.order, prev.order);
  });
});

describe('applyClose', () => {
  it('不存在或钉住签为无变更并返回原引用', () => {
    const prev = snapshot([createHomeTab()], [], '/home');
    const ghost = applyClose(prev, '/ghost');
    const pinned = applyClose(prev, '/home');
    assert.equal(ghost.changed, false);
    assert.equal(ghost.tabs, prev.tabs);
    assert.equal(pinned.changed, false);
    assert.equal(pinned.tabs, prev.tabs);
  });

  it('关后台签激活不动 jumpTo 为 null 且清理访问序', () => {
    const prev = snapshot([createHomeTab(), tab('/a'), tab('/b')], ['/a', '/b'], '/b');
    const result = applyClose(prev, '/a');
    assert.equal(result.changed, true);
    assert.equal(result.jumpTo, null);
    assert.deepEqual(result.order, ['/b']);
    assert.equal(prev.activeFullPath, '/b');
  });

  it('关激活签回 MRU 最近幸存签', () => {
    const tabs = [createHomeTab(), tab('/a'), tab('/b'), tab('/c')];
    const result = applyClose(snapshot(tabs, ['/c', '/a', '/b'], '/a'), '/a');
    assert.equal(result.jumpTo, '/c');
  });

  it('空访问序退化位置邻接：中签关右邻、末签关左邻', () => {
    const tabs = [createHomeTab(), tab('/x'), tab('/y')];
    assert.equal(applyClose(snapshot(tabs, [], '/x'), '/x').jumpTo, '/y');
    assert.equal(applyClose(snapshot(tabs, [], '/y'), '/y').jumpTo, '/x');
  });

  it('访问序里的死引用不挡 MRU', () => {
    const tabs = [createHomeTab(), tab('/a'), tab('/b')];
    const result = applyClose(snapshot(tabs, ['/gone', '/a', '/b'], '/b'), '/b');
    assert.equal(result.jumpTo, '/a');
    assert.deepEqual(result.order, ['/a']);
  });
});

describe('applyCloseOthers', () => {
  it('目标签不存在时保持原样不误关其他签', () => {
    const prev = snapshot([createHomeTab(), tab('/a'), tab('/b')], ['/a', '/b'], '/a');
    const result = applyCloseOthers(prev, '/ghost');
    assert.equal(result.changed, false);
    assert.equal(result.tabs, prev.tabs);
    assert.equal(result.order, prev.order);
    assert.equal(result.jumpTo, null);
  });

  it('保留钉住签与目标签并清理访问序', () => {
    const prev = snapshot(
      [createHomeTab(), tab('/a'), tab('/b'), tab('/c')],
      ['/c', '/a', '/b', '/home'],
      '/c',
    );
    const result = applyCloseOthers(prev, '/b');
    assert.deepEqual(
      result.tabs.map((t) => t.fullPath),
      ['/home', '/b'],
    );
    assert.deepEqual(result.order, ['/b', '/home']);
    assert.equal(result.jumpTo, '/b');
  });

  it('激活签幸存时不跳转', () => {
    const prev = snapshot([createHomeTab(), tab('/a'), tab('/b')], [], '/b');
    assert.equal(applyCloseOthers(prev, '/b').jumpTo, null);
  });

  it('没有可关的其他签时为无变更', () => {
    const prev = snapshot([createHomeTab(), tab('/b')], ['/b'], '/b');
    const result = applyCloseOthers(prev, '/b');
    assert.equal(result.changed, false);
    assert.equal(result.tabs, prev.tabs);
  });
});

describe('applyCloseAll', () => {
  it('仅留钉住签；激活被关回首个钉住签，访问序按幸存签修剪', () => {
    const pinned = tab('/pinned', { affix: true });
    const prev = snapshot(
      [createHomeTab(), pinned, tab('/a')],
      ['/a', '/pinned', '/home'],
      '/a',
    );
    const result = applyCloseAll(prev);
    assert.deepEqual(
      result.tabs.map((t) => t.fullPath),
      ['/home', '/pinned'],
    );
    assert.deepEqual(result.order, ['/pinned', '/home']);
    assert.equal(result.jumpTo, '/home');
  });

  it('激活本就是钉住签时不跳转', () => {
    const prev = snapshot([createHomeTab(), tab('/a')], [], '/home');
    assert.equal(applyCloseAll(prev).jumpTo, null);
  });

  it('没有可关签时为无变更', () => {
    const prev = snapshot([createHomeTab()], ['/home'], '/home');
    const result = applyCloseAll(prev);
    assert.equal(result.changed, false);
    assert.equal(result.tabs, prev.tabs);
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
    assert.equal(right.order, prev.order);
    assert.equal(left.order, prev.order);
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
