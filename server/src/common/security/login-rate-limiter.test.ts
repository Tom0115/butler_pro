import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { LoginRateLimiter, MemoryRateLimitStore } from './login-rate-limiter.js';

// 登录限流器单测（2026-10-21 审计加固）：重点锚定原实现的两个隐患——
// ① 内存无硬上限（海量 IP 可打爆）；② 窗口过期语义。
// 时间一律显式传入 now，不依赖真实时钟（可确定性复现）。

const WINDOW = 15 * 60 * 1000;

describe('LoginRateLimiter（窗口与计数）', () => {
  it('窗口内未达阈值不限流', () => {
    const l = new LoginRateLimiter({ maxFails: 3, windowMs: WINDOW, maxEntries: 100 });
    const t = 1000;
    for (let i = 0; i < 2; i++) l.recordFailure('1.1.1.1', t);
    assert.equal(l.isLimited('1.1.1.1', t), false);
  });

  it('达到阈值即限流（第 N 次失败后开始拒绝）', () => {
    const l = new LoginRateLimiter({ maxFails: 3, windowMs: WINDOW, maxEntries: 100 });
    const t = 1000;
    for (let i = 0; i < 3; i++) l.recordFailure('1.1.1.1', t);
    assert.equal(l.isLimited('1.1.1.1', t), true);
  });

  it('窗口过期后自动解限（惰性过期）', () => {
    const l = new LoginRateLimiter({ maxFails: 2, windowMs: WINDOW, maxEntries: 100 });
    const t = 1000;
    for (let i = 0; i < 2; i++) l.recordFailure('1.1.1.1', t);
    assert.equal(l.isLimited('1.1.1.1', t), true);
    assert.equal(l.isLimited('1.1.1.1', t + WINDOW + 1), false);
  });

  it('窗口过期后重新计数（不是累加到旧窗口）', () => {
    const l = new LoginRateLimiter({ maxFails: 2, windowMs: WINDOW, maxEntries: 100 });
    const t = 1000;
    l.recordFailure('1.1.1.1', t);
    l.recordFailure('1.1.1.1', t);
    assert.equal(l.isLimited('1.1.1.1', t), true);
    const t2 = t + WINDOW + 1;
    l.recordFailure('1.1.1.1', t2); // 新窗口第 1 次
    assert.equal(l.isLimited('1.1.1.1', t2), false);
  });

  it('登录成功清零', () => {
    const l = new LoginRateLimiter({ maxFails: 2, windowMs: WINDOW, maxEntries: 100 });
    const t = 1000;
    l.recordFailure('1.1.1.1', t);
    l.recordFailure('1.1.1.1', t);
    assert.equal(l.isLimited('1.1.1.1', t), true);
    l.reset('1.1.1.1');
    assert.equal(l.isLimited('1.1.1.1', t), false);
  });

  it('不同 IP 互不影响', () => {
    const l = new LoginRateLimiter({ maxFails: 2, windowMs: WINDOW, maxEntries: 100 });
    const t = 1000;
    l.recordFailure('a', t);
    l.recordFailure('a', t);
    assert.equal(l.isLimited('a', t), true);
    assert.equal(l.isLimited('b', t), false);
  });
});

describe('MemoryRateLimitStore（硬上限——原实现的隐患）', () => {
  it('条目数永不超过 maxEntries（海量 IP 打不爆内存）', () => {
    const store = new MemoryRateLimitStore(10);
    for (let i = 0; i < 1000; i++) {
      store.set(`ip-${i}`, { count: 1, windowStart: 1000 + i });
    }
    assert.equal(store.size(), 10);
  });

  it('淘汰的是最早窗口的条目（保留最新威胁）', () => {
    const store = new MemoryRateLimitStore(3);
    store.set('oldest', { count: 1, windowStart: 1000 });
    store.set('mid', { count: 1, windowStart: 2000 });
    store.set('newest', { count: 1, windowStart: 3000 });
    // 触发淘汰
    store.set('newer', { count: 1, windowStart: 4000 });
    assert.equal(store.get('oldest'), undefined, '最早应被淘汰');
    assert.notEqual(store.get('newest'), undefined, '最新应保留');
    assert.notEqual(store.get('newer'), undefined);
  });

  it('同 key 重复 set 不增加条目数（更新而非追加）', () => {
    const store = new MemoryRateLimitStore(100);
    for (let i = 0; i < 50; i++) store.set('same', { count: i, windowStart: 1000 + i });
    assert.equal(store.size(), 1);
    assert.equal(store.get('same')?.count, 49);
  });

  it('限流器整体也不超硬上限（集成验证）', () => {
    const l = new LoginRateLimiter({ maxFails: 2, windowMs: WINDOW, maxEntries: 5 });
    for (let i = 0; i < 500; i++) l.recordFailure(`10.0.0.${i}`, 1000);
    assert.equal(l.size(), 5);
  });
});
