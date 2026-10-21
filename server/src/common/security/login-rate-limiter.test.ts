import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { LoginRateLimiter, MemoryRateLimitStore } from './login-rate-limiter.js';

// 登录限流器单测（2026-10-21 审计加固，两轮）：
// 第一轮修「内存无硬上限」；第二轮把默认存储换成 DB（重启不清零、多实例共享），
// 接口因此全部异步——本文件用 MemoryRateLimitStore 做确定性验证（DB 实现由
// pnpm probe:ratelimit 真库覆盖）。
// 时间一律显式传入 now，不依赖真实时钟。

const WINDOW = 15 * 60 * 1000;
const mk = (maxFails: number, maxEntries = 100) =>
  new LoginRateLimiter({ maxFails, windowMs: WINDOW, maxEntries });

describe('LoginRateLimiter（窗口与计数）', () => {
  it('窗口内未达阈值不限流', async () => {
    const l = mk(3);
    const t = 1000;
    for (let i = 0; i < 2; i++) await l.recordFailure('1.1.1.1', t);
    assert.equal(await l.isLimited('1.1.1.1', t), false);
  });

  it('达到阈值即限流（第 N 次失败后开始拒绝）', async () => {
    const l = mk(3);
    const t = 1000;
    for (let i = 0; i < 3; i++) await l.recordFailure('1.1.1.1', t);
    assert.equal(await l.isLimited('1.1.1.1', t), true);
  });

  it('窗口过期后自动解限（惰性过期）', async () => {
    const l = mk(2);
    const t = 1000;
    for (let i = 0; i < 2; i++) await l.recordFailure('1.1.1.1', t);
    assert.equal(await l.isLimited('1.1.1.1', t), true);
    assert.equal(await l.isLimited('1.1.1.1', t + WINDOW + 1), false);
  });

  it('窗口过期后重新计数（不是累加到旧窗口）', async () => {
    const l = mk(2);
    const t = 1000;
    await l.recordFailure('1.1.1.1', t);
    await l.recordFailure('1.1.1.1', t);
    assert.equal(await l.isLimited('1.1.1.1', t), true);
    const t2 = t + WINDOW + 1;
    await l.recordFailure('1.1.1.1', t2); // 新窗口第 1 次
    assert.equal(await l.isLimited('1.1.1.1', t2), false);
  });

  it('登录成功清零', async () => {
    const l = mk(2);
    const t = 1000;
    await l.recordFailure('1.1.1.1', t);
    await l.recordFailure('1.1.1.1', t);
    assert.equal(await l.isLimited('1.1.1.1', t), true);
    await l.reset('1.1.1.1');
    assert.equal(await l.isLimited('1.1.1.1', t), false);
  });

  it('不同 IP 互不影响', async () => {
    const l = mk(2);
    const t = 1000;
    await l.recordFailure('a', t);
    await l.recordFailure('a', t);
    assert.equal(await l.isLimited('a', t), true);
    assert.equal(await l.isLimited('b', t), false);
  });

  it('并发计数不丢（increment 必须是原子操作）', async () => {
    const l = mk(100);
    const t = 1000;
    // 模拟 20 个并发失败：若实现是「读-改-写」会丢计数，最终 count < 20
    await Promise.all(Array.from({ length: 20 }, () => l.recordFailure('1.1.1.1', t)));
    const rec = await l.size(); // 触发一次 store 访问
    assert.equal(rec, 1, '应只有 1 个 key');
    // 用 isLimited 的阈值反推计数：maxFails=100 时未限流；再补 80 次应到 100
    for (let i = 0; i < 80; i++) await l.recordFailure('1.1.1.1', t);
    assert.equal(await l.isLimited('1.1.1.1', t), true, '累计 100 次后应限流（说明前 20 次没丢）');
  });

  it('cleanupExpired 清除过期窗口（防表无限增长）', async () => {
    const l = mk(2);
    const t = 1000;
    await l.recordFailure('old', t);
    await l.recordFailure('new', t + WINDOW + 1);
    const removed = await l.cleanupExpired(t + WINDOW + 1);
    assert.equal(removed, 1, '应只清掉过期的 old');
    assert.equal(await l.size(), 1);
  });
});

describe('MemoryRateLimitStore（硬上限——第一轮的隐患）', () => {
  it('条目数永不超过 maxEntries（海量 IP 打不爆内存）', async () => {
    const store = new MemoryRateLimitStore(10);
    for (let i = 0; i < 1000; i++) {
      await store.set(`ip-${i}`, { count: 1, windowStart: 1000 + i });
    }
    assert.equal(await store.size(), 10);
  });

  it('淘汰的是最早窗口的条目（保留最新威胁）', async () => {
    const store = new MemoryRateLimitStore(3);
    await store.set('oldest', { count: 1, windowStart: 1000 });
    await store.set('mid', { count: 1, windowStart: 2000 });
    await store.set('newest', { count: 1, windowStart: 3000 });
    await store.set('newer', { count: 1, windowStart: 4000 });
    assert.equal(await store.get('oldest'), undefined, '最早应被淘汰');
    assert.notEqual(await store.get('newest'), undefined, '最新应保留');
    assert.notEqual(await store.get('newer'), undefined);
  });

  it('同 key 重复 set 不增加条目数（更新而非追加）', async () => {
    const store = new MemoryRateLimitStore(100);
    for (let i = 0; i < 50; i++) await store.set('same', { count: i, windowStart: 1000 + i });
    assert.equal(await store.size(), 1);
    assert.equal((await store.get('same'))?.count, 49);
  });

  it('限流器整体也不超硬上限（集成验证）', async () => {
    const l = mk(2, 5);
    for (let i = 0; i < 500; i++) await l.recordFailure(`10.0.0.${i}`, 1000);
    assert.equal(await l.size(), 5);
  });
});
