import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createDiscardDialogGate, type DiscardDialogHandle } from './discard-dialog-gate';
import type { TabDiscardTarget } from '../../stores/tabbar/model';

interface HarnessDialog {
  handle: DiscardDialogHandle;
  settle: (abandon: boolean) => void;
  targets: readonly TabDiscardTarget[];
  destroyed: boolean;
}

function harness() {
  const opened: HarnessDialog[] = [];
  const gate = createDiscardDialogGate((targets, settle) => {
    const record: HarnessDialog = {
      handle: {
        destroy: () => {
          record.destroyed = true;
        },
      },
      settle,
      targets,
      destroyed: false,
    };
    opened.push(record);
    return record.handle;
  });
  return { gate, opened };
}

const TARGETS: readonly TabDiscardTarget[] = [{ identity: '/a', label: 'A' }];

describe('createDiscardDialogGate', () => {
  it('confirm 打开弹窗并返回 promise，用户应答后 resolve 且活跃态清空', async () => {
    const { gate, opened } = harness();
    const pending = gate.confirm(TARGETS);
    assert.equal(opened.length, 1);
    assert.equal(gate.hasActive(), true);
    opened[0]?.settle(true);
    assert.equal(await pending, true);
    assert.equal(gate.hasActive(), false);
    assert.equal(opened[0]?.destroyed, false);
  });

  it('新 confirm 顶掉挂起弹窗：旧 promise 以取消收口并销毁，新弹窗接管', async () => {
    const { gate, opened } = harness();
    const first = gate.confirm(TARGETS);
    const second = gate.confirm([{ identity: '/b', label: 'B' }]);
    assert.equal(opened.length, 2);
    assert.equal(opened[0]?.destroyed, true);
    assert.equal(await first, false);
    assert.equal(gate.hasActive(), true);
    opened[1]?.settle(true);
    assert.equal(await second, true);
  });

  it('sweep 收掉孤儿弹窗：取消语义 resolve 且销毁句柄', async () => {
    const { gate, opened } = harness();
    const pending = gate.confirm(TARGETS);
    gate.sweep();
    assert.equal(await pending, false);
    assert.equal(opened[0]?.destroyed, true);
    assert.equal(gate.hasActive(), false);
  });

  it('取消后迟到的用户应答被忽略', async () => {
    const { gate, opened } = harness();
    const pending = gate.confirm(TARGETS);
    gate.sweep();
    opened[0]?.settle(true);
    assert.equal(await pending, false);
  });

  it('hasActive 反映活跃弹窗生命周期', async () => {
    const { gate, opened } = harness();
    const pending = gate.confirm(TARGETS);
    assert.equal(gate.hasActive(), true);
    opened[0]?.settle(false);
    assert.equal(await pending, false);
    assert.equal(gate.hasActive(), false);
  });
});
