import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { computeTabbarScrollTarget, type TabbarScrollInput } from './tabbar-scroll';

function input(overrides: Partial<TabbarScrollInput> = {}): TabbarScrollInput {
  return {
    containerRect: { left: 100, right: 500 },
    activeRect: { left: 160, right: 240 },
    scrollLeft: 0,
    scrollWidth: 800,
    clientWidth: 400,
    margin: 20,
    ...overrides,
  };
}

describe('computeTabbarScrollTarget', () => {
  it('无溢出时不滚动', () => {
    assert.equal(computeTabbarScrollTarget(input({ scrollWidth: 400 })), null);
  });

  it('容器零宽时不滚动', () => {
    assert.equal(computeTabbarScrollTarget(input({ clientWidth: 0, scrollWidth: 0 })), null);
  });

  it('激活项完整位于安全区内时不滚动', () => {
    assert.equal(computeTabbarScrollTarget(input({ activeRect: { left: 140, right: 220 }, scrollLeft: 50 })), null);
  });

  it('激活项贴安全区右边界时不滚动', () => {
    assert.equal(computeTabbarScrollTarget(input({ activeRect: { left: 400, right: 480 } })), null);
  });

  it('激活项越过左侧安全区时向左滚动到安全区', () => {
    const result = computeTabbarScrollTarget(
      input({ activeRect: { left: 80, right: 160 }, scrollLeft: 100 }),
    );
    assert.deepEqual(result, { target: 60, delta: -40 });
  });

  it('激活项越过右侧安全区时向右滚动到安全区', () => {
    const result = computeTabbarScrollTarget(
      input({ activeRect: { left: 440, right: 520 }, scrollLeft: 0 }),
    );
    assert.deepEqual(result, { target: 40, delta: 40 });
  });

  it('目标超过最大滚动量时钳制到末端', () => {
    const result = computeTabbarScrollTarget(
      input({
        activeRect: { left: 600, right: 700 },
        scrollLeft: 0,
        scrollWidth: 600,
        clientWidth: 400,
      }),
    );
    assert.deepEqual(result, { target: 200, delta: 200 });
  });

  it('目标小于零时钳制到起点', () => {
    const result = computeTabbarScrollTarget(
      input({ activeRect: { left: 50, right: 130 }, scrollLeft: 30 }),
    );
    assert.deepEqual(result, { target: 0, delta: -30 });
  });

  it('窄视口下安全边距不超过容器半宽', () => {
    const result = computeTabbarScrollTarget(
      input({
        containerRect: { left: 100, right: 130 },
        activeRect: { left: 110, right: 140 },
        scrollLeft: 10,
        scrollWidth: 100,
        clientWidth: 30,
        margin: 20,
      }),
    );
    assert.deepEqual(result, { target: 5, delta: -5 });
  });

  it('激活项宽于安全区时优先对齐左侧', () => {
    const result = computeTabbarScrollTarget(
      input({
        containerRect: { left: 100, right: 300 },
        activeRect: { left: 100, right: 400 },
        scrollLeft: 50,
        scrollWidth: 500,
        clientWidth: 200,
      }),
    );
    assert.deepEqual(result, { target: 30, delta: -20 });
  });

  it('所需滚动量在容差内时不滚动', () => {
    assert.equal(
      computeTabbarScrollTarget(input({ activeRect: { left: 119, right: 199 }, scrollLeft: 50 })),
      null,
    );
  });
});
