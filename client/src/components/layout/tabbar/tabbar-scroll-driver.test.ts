import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { TabbarScrollDriver, type TabbarScrollDriverDeps, type TabbarScrollElement } from './tabbar-scroll-driver';

const SETTLE_MS = 1000;
const DURATION_MS = 100;

interface Harness {
  env: Pick<TabbarScrollDriverDeps, 'measure' | 'requestFrame' | 'scheduleTimer' | 'onVisibilityChange' | 'prefersReducedMotion' | 'isDocumentHidden'>;
  measurement: { target: number } | null;
  reducedMotion: boolean;
  hidden: boolean;
  frames: Map<number, (now: number) => void>;
  timers: Map<number, { callback: () => void; ms: number }>;
  visibilityListeners: Array<() => void>;
  frameSeq: { value: number };
  timerSeq: { value: number };
  pumpFrame: (now: number) => boolean;
  fireSettleTimer: () => boolean;
  emitVisibility: () => void;
}

function createHarness(): Harness {
  const frames = new Map<number, (now: number) => void>();
  const timers = new Map<number, { callback: () => void; ms: number }>();
  const visibilityListeners: Array<() => void> = [];
  const frameSeq = { value: 0 };
  const timerSeq = { value: 0 };
  const state = { measurement: null as { target: number } | null, reducedMotion: false, hidden: false };
  const harness: Harness = {
    env: {
      measure: () => state.measurement,
      requestFrame(callback) {
        const id = ++frameSeq.value;
        frames.set(id, callback);
        return () => frames.delete(id);
      },
      scheduleTimer(callback, ms) {
        const id = ++timerSeq.value;
        timers.set(id, { callback, ms });
        return () => timers.delete(id);
      },
      onVisibilityChange(listener) {
        visibilityListeners.push(listener);
        return () => {
          const index = visibilityListeners.indexOf(listener);
          if (index >= 0) visibilityListeners.splice(index, 1);
        };
      },
      prefersReducedMotion: () => state.reducedMotion,
      isDocumentHidden: () => state.hidden,
    },
    get measurement() {
      return state.measurement;
    },
    set measurement(value: { target: number } | null) {
      state.measurement = value;
    },
    get reducedMotion() {
      return state.reducedMotion;
    },
    set reducedMotion(value: boolean) {
      state.reducedMotion = value;
    },
    get hidden() {
      return state.hidden;
    },
    set hidden(value: boolean) {
      state.hidden = value;
    },
    frames,
    timers,
    visibilityListeners,
    frameSeq,
    timerSeq,
    pumpFrame(now: number) {
      const first = frames.keys().next();
      if (first.done) return false;
      const callback = frames.get(first.value);
      frames.delete(first.value);
      callback?.(now);
      return true;
    },
    fireSettleTimer() {
      for (const [id, timer] of timers) {
        if (timer.ms !== SETTLE_MS) continue;
        timers.delete(id);
        timer.callback();
        return true;
      }
      return false;
    },
    emitVisibility() {
      for (const listener of visibilityListeners) listener();
    },
  };
  return harness;
}

interface ElementHarness {
  el: TabbarScrollElement;
  emit: (type: 'wheel' | 'pointerdown' | 'touchstart') => void;
  listenerCount: (type: 'wheel' | 'pointerdown' | 'touchstart') => number;
}

function createScrollElement(initialScrollLeft = 0): ElementHarness {
  const listeners = new Map<string, Set<() => void>>();
  const el: TabbarScrollElement = {
    scrollLeft: initialScrollLeft,
    addEventListener(type, listener) {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(listener);
    },
    removeEventListener(type, listener) {
      listeners.get(type)?.delete(listener);
    },
  };
  return {
    el,
    emit(type) {
      for (const listener of listeners.get(type) ?? []) listener();
    },
    listenerCount(type) {
      return listeners.get(type)?.size ?? 0;
    },
  };
}

function assertNear(actual: number, expected: number, epsilon = 1e-6) {
  assert.ok(
    Math.abs(actual - expected) < epsilon,
    `expected ${actual} to be near ${expected}`,
  );
}

describe('TabbarScrollDriver', () => {
  it('smooth 滚动逐帧推进并精确落点，完成后无残留', () => {
    const harness = createHarness();
    const target = createScrollElement();
    const driver = new TabbarScrollDriver({ ...harness.env, durationMs: DURATION_MS });
    driver.bind(target.el);
    harness.measurement = { target: 300 };
    driver.reveal('smooth');
    assert.equal(harness.frames.size, 1);
    assert.equal(harness.timers.size, 1);

    assert.ok(harness.pumpFrame(0));
    assert.equal(target.el.scrollLeft, 0);
    assert.ok(harness.pumpFrame(50));
    assert.ok(target.el.scrollLeft > 0 && target.el.scrollLeft < 300);
    assert.ok(harness.pumpFrame(100));
    assertNear(target.el.scrollLeft, 300);
    assert.equal(harness.frames.size, 0);
    assert.equal(harness.timers.size, 0);
    assert.equal(harness.pumpFrame(116), false);
  });

  it('运行中重定向从当前位置续段并落新目标', () => {
    const harness = createHarness();
    const target = createScrollElement();
    const driver = new TabbarScrollDriver({ ...harness.env, durationMs: DURATION_MS });
    driver.bind(target.el);
    harness.measurement = { target: 300 };
    driver.reveal('smooth');
    assert.ok(harness.pumpFrame(0));
    assert.ok(harness.pumpFrame(16));
    const mid = target.el.scrollLeft;
    assert.ok(mid > 0 && mid < 300);

    harness.measurement = { target: 100 };
    driver.reveal('smooth');
    assert.equal(harness.frames.size, 1);
    assert.ok(harness.pumpFrame(32));
    assert.equal(target.el.scrollLeft, mid);
    assert.ok(harness.pumpFrame(132));
    assertNear(target.el.scrollLeft, 100);
    assert.equal(harness.frames.size, 0);
    assert.equal(harness.timers.size, 0);
  });

  it('同目标重入不重启动画与 settle 定时器', () => {
    const harness = createHarness();
    const target = createScrollElement();
    const driver = new TabbarScrollDriver({ ...harness.env, durationMs: DURATION_MS });
    driver.bind(target.el);
    harness.measurement = { target: 300 };
    driver.reveal('smooth');
    const timerId = harness.timerSeq.value;
    const frameId = harness.frameSeq.value;
    driver.reveal('smooth');
    assert.equal(harness.timerSeq.value, timerId);
    assert.equal(harness.frameSeq.value, frameId);
    assert.equal(harness.timers.size, 1);
    assert.equal(harness.frames.size, 1);
  });

  it('测量返回 null 时在途动画立刻停止', () => {
    const harness = createHarness();
    const target = createScrollElement();
    const driver = new TabbarScrollDriver({ ...harness.env, durationMs: DURATION_MS });
    driver.bind(target.el);
    harness.measurement = { target: 300 };
    driver.reveal('smooth');
    assert.ok(harness.pumpFrame(0));
    harness.measurement = null;
    driver.reveal('smooth');
    assert.equal(harness.frames.size, 0);
    assert.equal(harness.timers.size, 0);
    assert.equal(harness.pumpFrame(16), false);
  });

  it('用户意图事件打断动画并停在手位', () => {
    const harness = createHarness();
    const target = createScrollElement();
    const driver = new TabbarScrollDriver({ ...harness.env, durationMs: DURATION_MS });
    driver.bind(target.el);
    harness.measurement = { target: 300 };
    driver.reveal('smooth');
    assert.ok(harness.pumpFrame(0));
    assert.ok(harness.pumpFrame(16));
    const stoppedAt = target.el.scrollLeft;
    target.emit('wheel');
    assert.equal(harness.frames.size, 0);
    assert.equal(harness.timers.size, 0);
    assert.equal(harness.pumpFrame(32), false);
    assert.equal(target.el.scrollLeft, stoppedAt);
  });

  it('外部滚动接管时动画中止不与用户抢', () => {
    const harness = createHarness();
    const target = createScrollElement();
    const driver = new TabbarScrollDriver({ ...harness.env, durationMs: DURATION_MS });
    driver.bind(target.el);
    harness.measurement = { target: 300 };
    driver.reveal('smooth');
    assert.ok(harness.pumpFrame(0));
    assert.ok(harness.pumpFrame(16));
    assert.ok(target.el.scrollLeft > 2);
    target.el.scrollLeft = 0;
    assert.ok(harness.pumpFrame(32));
    assert.equal(target.el.scrollLeft, 0);
    assert.equal(harness.frames.size, 0);
    assert.equal(harness.timers.size, 0);
  });

  it('帧冻结时 settle 定时器瞬时补正到位（坑 264 回归）', () => {
    const harness = createHarness();
    const target = createScrollElement();
    const driver = new TabbarScrollDriver({ ...harness.env, durationMs: DURATION_MS });
    driver.bind(target.el);
    harness.measurement = { target: 300 };
    driver.reveal('smooth');
    assert.equal(target.el.scrollLeft, 0);
    assert.ok(harness.fireSettleTimer());
    assert.equal(target.el.scrollLeft, 300);
    assert.equal(harness.frames.size, 0);
    assert.equal(harness.timers.size, 0);
  });

  it('settle 定时器偏差在容差内时不补写', () => {
    const harness = createHarness();
    const target = createScrollElement(299.5);
    const driver = new TabbarScrollDriver({ ...harness.env, durationMs: DURATION_MS });
    driver.bind(target.el);
    harness.measurement = { target: 300 };
    driver.reveal('smooth');
    assert.ok(harness.fireSettleTimer());
    assert.equal(target.el.scrollLeft, 299.5);
  });

  it('恢复可见时立即补正到目标', () => {
    const harness = createHarness();
    const target = createScrollElement();
    const driver = new TabbarScrollDriver({ ...harness.env, durationMs: DURATION_MS });
    driver.bind(target.el);
    harness.measurement = { target: 300 };
    driver.reveal('smooth');
    assert.ok(harness.pumpFrame(0));
    assert.ok(harness.pumpFrame(16));
    harness.emitVisibility();
    assertNear(target.el.scrollLeft, 300);
    assert.equal(harness.frames.size, 0);
    assert.equal(harness.timers.size, 0);
  });

  it('进入隐藏态的可见性通知不触发补正', () => {
    const harness = createHarness();
    const target = createScrollElement();
    const driver = new TabbarScrollDriver({ ...harness.env, durationMs: DURATION_MS });
    driver.bind(target.el);
    harness.measurement = { target: 300 };
    driver.reveal('smooth');
    assert.ok(harness.pumpFrame(0));
    assert.ok(harness.pumpFrame(16));
    const mid = target.el.scrollLeft;
    harness.hidden = true;
    harness.emitVisibility();
    assert.equal(target.el.scrollLeft, mid);
    assert.equal(harness.frames.size, 1);
  });

  it('reduced-motion 下 smooth 降级为瞬时直达', () => {
    const harness = createHarness();
    const target = createScrollElement();
    const driver = new TabbarScrollDriver({ ...harness.env, durationMs: DURATION_MS });
    driver.bind(target.el);
    harness.reducedMotion = true;
    harness.measurement = { target: 300 };
    driver.reveal('smooth');
    assert.equal(target.el.scrollLeft, 300);
    assert.equal(harness.frames.size, 0);
    assert.equal(harness.timers.size, 0);
  });

  it('页面隐藏时 smooth 降级为瞬时直达', () => {
    const harness = createHarness();
    const target = createScrollElement();
    const driver = new TabbarScrollDriver({ ...harness.env, durationMs: DURATION_MS });
    driver.bind(target.el);
    harness.hidden = true;
    harness.measurement = { target: 300 };
    driver.reveal('smooth');
    assert.equal(target.el.scrollLeft, 300);
    assert.equal(harness.frames.size, 0);
    assert.equal(harness.timers.size, 0);
  });

  it('auto 行为一律瞬时直达', () => {
    const harness = createHarness();
    const target = createScrollElement();
    const driver = new TabbarScrollDriver({ ...harness.env, durationMs: DURATION_MS });
    driver.bind(target.el);
    harness.measurement = { target: 300 };
    driver.reveal('auto');
    assert.equal(target.el.scrollLeft, 300);
    assert.equal(harness.frames.size, 0);
    assert.equal(harness.timers.size, 0);
  });

  it('空测量时空转不调度任何资源', () => {
    const harness = createHarness();
    const target = createScrollElement();
    const driver = new TabbarScrollDriver({ ...harness.env, durationMs: DURATION_MS });
    driver.bind(target.el);
    harness.measurement = null;
    driver.reveal('smooth');
    driver.reveal('auto');
    assert.equal(harness.frames.size, 0);
    assert.equal(harness.timers.size, 0);
  });

  it('未绑定元素时 reveal 直接取消', () => {
    const harness = createHarness();
    const driver = new TabbarScrollDriver({ ...harness.env, durationMs: DURATION_MS });
    harness.measurement = { target: 300 };
    driver.reveal('smooth');
    assert.equal(harness.frames.size, 0);
  });

  it('destroy 释放帧、定时器、元素监听与可见性监听', () => {
    const harness = createHarness();
    const target = createScrollElement();
    const driver = new TabbarScrollDriver({ ...harness.env, durationMs: DURATION_MS });
    driver.bind(target.el);
    harness.measurement = { target: 300 };
    driver.reveal('smooth');
    driver.destroy();
    assert.equal(harness.frames.size, 0);
    assert.equal(harness.timers.size, 0);
    assert.equal(harness.visibilityListeners.length, 0);
    assert.equal(target.listenerCount('wheel'), 0);
    assert.equal(target.listenerCount('pointerdown'), 0);
    assert.equal(target.listenerCount('touchstart'), 0);
    target.emit('wheel');
    assert.equal(harness.pumpFrame(0), false);
  });

  it('换绑元素时旧元素监听解绑且在途动画取消', () => {
    const harness = createHarness();
    const first = createScrollElement();
    const second = createScrollElement();
    const driver = new TabbarScrollDriver({ ...harness.env, durationMs: DURATION_MS });
    driver.bind(first.el);
    harness.measurement = { target: 300 };
    driver.reveal('smooth');
    driver.bind(second.el);
    assert.equal(first.listenerCount('wheel'), 0);
    assert.equal(second.listenerCount('wheel'), 1);
    assert.equal(harness.frames.size, 0);
    assert.equal(harness.timers.size, 0);
  });

  it('动画自然完成后 settle 定时器已随收尾清理', () => {
    const harness = createHarness();
    const target = createScrollElement();
    const driver = new TabbarScrollDriver({ ...harness.env, durationMs: DURATION_MS });
    driver.bind(target.el);
    harness.measurement = { target: 300 };
    driver.reveal('smooth');
    assert.ok(harness.pumpFrame(0));
    assert.ok(harness.pumpFrame(50));
    assert.ok(harness.pumpFrame(100));
    assertNear(target.el.scrollLeft, 300);
    assert.equal(harness.timers.size, 0);
    assert.equal(harness.fireSettleTimer(), false);
    assertNear(target.el.scrollLeft, 300);
  });
});
