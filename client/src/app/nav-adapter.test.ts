import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { NAV_ENTRIES } from './nav-registry';
import { toMenuOptions } from './nav-adapter';
import { ROUTE_DEFS } from './route-defs';

describe('toMenuOptions', () => {
  const options = toMenuOptions(NAV_ENTRIES);

  it('顶层条目逐条映射且顺序保持', () => {
    assert.equal(options.length, NAV_ENTRIES.length);
    assert.equal(options[0]?.key, 'Dashboard');
    assert.equal(options[options.length - 1]?.key, 'system');
  });

  it('live 叶子 label 取事实表 title、key 即 RouteKey', () => {
    assert.equal(options[0]?.label, ROUTE_DEFS.Dashboard.title);
    assert.equal(options[0]?.key, 'Dashboard');
  });

  it('父节点携带 children 且手风琴结构成立（无第三层）', () => {
    const sale = options.find((option) => option.key === 'sale');
    assert.ok(sale?.children?.length);
    for (const child of sale.children) {
      assert.equal(child.children, undefined);
    }
  });

  it('reserved 子项渲染为 disabled', () => {
    const purchase = options.find((option) => option.key === 'purchase');
    assert.ok(purchase?.children?.length);
    for (const child of purchase.children) {
      assert.equal(child.disabled, true);
    }
  });

  it('reserved 顶层叶子（含可选 icon）同样走 reserved 分支', () => {
    const reserved = toMenuOptions(
      [{ phase: 'reserved', key: 'future', label: '占位', icon: 'home' }],
      () => () => 'icon',
    );
    assert.equal(reserved[0]?.disabled, true);
    assert.equal(typeof reserved[0]?.icon, 'function');
  });

  it('icon 渲染器注入后父/顶层叶子有 icon、子项无 icon', () => {
    const withIcons = toMenuOptions(NAV_ENTRIES, () => () => 'icon');
    assert.equal(typeof withIcons[0]?.icon, 'function');
    const sale = withIcons.find((option) => option.key === 'sale');
    assert.equal(typeof sale?.icon, 'function');
    for (const child of sale?.children ?? []) {
      assert.equal(child.icon, undefined);
    }
  });

  it('不注入渲染器则 icon 字段缺省', () => {
    for (const option of options) {
      assert.equal(option.icon, undefined);
    }
  });
});
