import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isMovable, moveByStep, rowMenuOptions } from './col-settings-menu.js';
import type { PanelColumn } from './col-settings-types.js';
import type { ProColumn } from './types.js';

/**
 * 「配置展示列」行菜单与区内调序的行为锚。
 *
 * 行菜单是拖拽的键盘等价通道，禁用态必须与拖拽 onMove 的换位拒绝同口径——
 * 否则会出现「拖不动但菜单能移」的裂缝（墙列 movable:false 被挤动 = 页面列序
 * 与用户预期不符，且持久化后刷新仍在）。这里钉三条：
 * ① 墙列不可被相邻换位挤动（上移看前一位、下移看后一位）；
 * ② 首末位边界禁用，越界移动返回 null（不发空转 emit）；
 * ③ entry 形态（pinEnabled=false）菜单只剩移动与自适应，不含任何固定项。
 */
function col(key: string, extra: Partial<ProColumn> = {}): ProColumn {
  return { key, title: key, ...extra } as ProColumn;
}

function panel(key: string, pinned: PanelColumn['pinned'] = false, extra: Partial<ProColumn> = {}): PanelColumn {
  return { col: col(key, extra), pinned };
}

function keys(list: readonly PanelColumn[]): string[] {
  return list.map((c) => c.col.key);
}

const CTX = { pinEnabled: true, canPin: () => true };

describe('isMovable', () => {
  it('movable 缺省为可动，显式 false 为墙', () => {
    assert.equal(isMovable(panel('a')), true);
    assert.equal(isMovable(panel('a', false, { movable: false })), false);
  });
});

describe('moveByStep', () => {
  const list = [panel('a'), panel('b'), panel('c')];

  it('上移/下移返回新数组，不改原数组', () => {
    const up = moveByStep(list, 'c', 'up');
    assert.deepEqual(keys(up!), ['a', 'c', 'b']);
    const down = moveByStep(list, 'a', 'down');
    assert.deepEqual(keys(down!), ['b', 'a', 'c']);
    assert.deepEqual(keys(list), ['a', 'b', 'c']);
  });

  it('首位上移、末位下移返回 null（调用方据此不提交）', () => {
    assert.equal(moveByStep(list, 'a', 'up'), null);
    assert.equal(moveByStep(list, 'c', 'down'), null);
  });

  it('未知 key 返回 null', () => {
    assert.equal(moveByStep(list, 'zzz', 'up'), null);
  });
});

describe('rowMenuOptions', () => {
  it('首位上移禁用、末位下移禁用', () => {
    const list = [panel('a'), panel('b')];
    const first = rowMenuOptions(list[0]!, list, CTX);
    const last = rowMenuOptions(list[1]!, list, CTX);
    assert.equal(first.find((o) => o.key === 'up')?.disabled, true);
    assert.equal(first.find((o) => o.key === 'down')?.disabled, false);
    assert.equal(last.find((o) => o.key === 'down')?.disabled, true);
    assert.equal(last.find((o) => o.key === 'up')?.disabled, false);
  });

  it('前一位是墙则上移禁用（换位会挤动墙列）', () => {
    const list = [panel('wall', false, { movable: false }), panel('b')];
    const opts = rowMenuOptions(list[1]!, list, CTX);
    assert.equal(opts.find((o) => o.key === 'up')?.disabled, true);
  });

  it('后一位是墙则下移禁用', () => {
    const list = [panel('a'), panel('wall', false, { movable: false })];
    const opts = rowMenuOptions(list[0]!, list, CTX);
    assert.equal(opts.find((o) => o.key === 'down')?.disabled, true);
  });

  it('pinEnabled=false 时不含任何固定项', () => {
    const list = [panel('a')];
    const opts = rowMenuOptions(list[0]!, list, { ...CTX, pinEnabled: false });
    assert.deepEqual(
      opts.map((o) => o.key),
      ['up', 'down', 'd-size', 'autosize'],
    );
  });

  it('固定可行性谓词拒则禁用，已固定的那侧禁用', () => {
    const list = [panel('a', 'start'), panel('b')];
    const denied = rowMenuOptions(list[1]!, list, { ...CTX, canPin: () => false });
    assert.equal(denied.find((o) => o.key === 'start')?.disabled, true);
    assert.equal(denied.find((o) => o.key === 'end')?.disabled, true);
    const pinned = rowMenuOptions(list[0]!, list, CTX);
    assert.equal(pinned.find((o) => o.key === 'start')?.disabled, true);
    assert.equal(pinned.find((o) => o.key === 'none')?.disabled, false);
  });

  it('未固定列「取消固定」禁用', () => {
    const list = [panel('a')];
    const opts = rowMenuOptions(list[0]!, list, CTX);
    assert.equal(opts.find((o) => o.key === 'none')?.disabled, true);
  });
});
