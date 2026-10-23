import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { layoutOf, sameLayout, splitZones } from './col-settings-zones.js';
import type { PanelColumn, PanelLayout } from './col-settings-types.js';
import type { ProColumn } from './types.js';

/**
 * 「配置展示列」三分区切分与提交对账的行为锚。
 *
 * 三轮交互（拖拽/行菜单/跨区固定）最终都收敛到两个纯函数，语义最容易在重构中
 * 被悄悄改掉的是第二条——**提交载荷按分区数组位置取 keys，不按 item.pinned 重切**：
 * 拖拽松手瞬间 DOM 已是终态、但 props 回流前的 pinned 字段还是旧值，若按 pinned
 * 重切会把刚拖进固定区的列又归回中心区（用户看到「拖了但没固定」且被持久化）。
 * 这里用「pinned 与所在分区不一致」的构造直接钉死它。
 */
function col(key: string): ProColumn {
  return { key, title: key } as ProColumn;
}

function panel(key: string, pinned: PanelColumn['pinned'] = false): PanelColumn {
  return { col: col(key), pinned };
}

describe('splitZones', () => {
  it('按 pinned 三桶分，桶内保持入参序', () => {
    const cols = [panel('s1', 'start'), panel('c1'), panel('s2', 'start'), panel('e1', 'end'), panel('c2')];
    const { lists, layout } = splitZones(cols);
    assert.deepEqual(
      lists.start.map((c) => c.col.key),
      ['s1', 's2'],
    );
    assert.deepEqual(
      lists.center.map((c) => c.col.key),
      ['c1', 'c2'],
    );
    assert.deepEqual(
      lists.end.map((c) => c.col.key),
      ['e1'],
    );
    assert.deepEqual(layout, { start: ['s1', 's2'], center: ['c1', 'c2'], end: ['e1'] });
  });

  it('空输入产出三空桶', () => {
    const { lists, layout } = splitZones([]);
    assert.deepEqual(layout, { start: [], center: [], end: [] });
    assert.equal(lists.center.length, 0);
  });
});

describe('layoutOf', () => {
  it('按分区数组位置取 keys，忽略 item.pinned 旧值（拖拽后时序陷阱）', () => {
    // b 的 pinned 仍是 false（引擎未回流），但它已被拖进 start 分区
    const zones = { start: [panel('b')], center: [panel('a')], end: [] };
    assert.deepEqual(layoutOf(zones), { start: ['b'], center: ['a'], end: [] });
  });

  it('不重排、不去重（位置即意图）', () => {
    const zones = { start: [], center: [panel('c'), panel('a'), panel('b')], end: [] };
    assert.deepEqual(layoutOf(zones).center, ['c', 'a', 'b']);
  });
});

describe('sameLayout', () => {
  const base: PanelLayout = { start: ['a'], center: ['b', 'c'], end: [] };

  it('同布局判真（含分区内序）', () => {
    assert.equal(sameLayout(base, { start: ['a'], center: ['b', 'c'], end: [] }), true);
  });

  it('分区内序变化判假', () => {
    assert.equal(sameLayout(base, { start: ['a'], center: ['c', 'b'], end: [] }), false);
  });

  it('跨区移动判假', () => {
    assert.equal(sameLayout(base, { start: ['a', 'b'], center: ['c'], end: [] }), false);
  });

  it('分隔符不可碰撞：["a,b"] 与 ["a","b"] 判假（join(",") 会漏判）', () => {
    assert.equal(
      sameLayout({ start: [], center: ['a,b'], end: [] }, { start: [], center: ['a', 'b'], end: [] }),
      false,
    );
  });
});
